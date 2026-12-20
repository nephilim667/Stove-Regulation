// CONFIGURATION SECONDARY V2.1.2 - NETWORK DEPENDENCY OPTIMIZATION - CONDENSED LOG
let SCRIPT_VERSION = "2.1.2";
let CONFIG = {
    // --- PARAMÈTRES GÉNÉRAUX ---
    Debug: false,
    BufferTempId: 100,                  // Sonde: Buffer Temp
    BufferInputId: 102,                 // Sonde: Buffer Input Temp (Vient du poêle)
    BufferOutputId: 101,                // Sonde: Buffer Output Temp (Retour froid)
    CirculatorRelayId: 0,
    PrimaryShellyIP: "192.168.0.153",

    // --- ANALYSE DE TENDANCE  ---
    SmoothingMinutes: 5,
    CheckIntervalMs: 10000,             // 10 secondes (Haute résolution)

    // --- LOGIQUE DE DISTRIBUTION ---
    MinBufferTempStart: 60,             // Seuil de démarrage 1 (température haute du ballon)
    MinBufferTempOutStart: 40.0,        // Seuil de démarrage 2 (eau allant a la vanne trois voies)
    MinBufferTempStopPrimaryOn: 42.0,   // Seuil d'arrêt quand le poêle CHAUFFE (Sécurité/Confort)
    MinBufferTempStopPrimaryOff: 35.0,  // Seuil d'arrêt quand le poêle est ÉTEINT (Réserve max)
    MinRunTimeMinutes: 15,              // Anti-court-cycle (Respect des TRV Tuya)
    DiffSecurityAdjustementTemp: 5,     // Valeur utilisé pour ajusté la sécurité anti-vapirisation, sans avec double lock le circulateur ne démarre jamais
    
    // --- MQTT CONFIG ---
    MqttDataTopic: "shelly/buffer/monitoring",
    MqttLogTopic: "shelly/buffer/debuglog",

    // --- HA MQTT CONTROL ---
    MqttGetConfigTopic: "shelly/buffer/config/get",
    MqttSetConfigTopic: "shelly/buffer/config/set",
    MqttControlTopic: "shelly/buffer/control",
};

// --- VARIABLES D'ÉTAT ---
let waterOutHist = []; let waterInHist = []; let BufferHist = [];
let isRunning = false; let isEmergencyMode = false;
let primaryIsOn = false;
let primaryStatus = "ONLINE";
let packetCounter = 0;
let loopCounter = 0; 					// Compteur pour alterner les requêtes non urgentes
let maxSamples = Math.ceil((CONFIG.SmoothingMinutes * 60) / (CONFIG.CheckIntervalMs / 1000));
let lastStartTime = 0;
let lastReason = "Script démarré";
let primaryFailCount = 0; 				// Compteur d'échecs consécutifs réseau primaire

function getAvg(h) { if(!h.length) return null; let s=0; for(let i=0; i<h.length; i++) s+=h[i]; return s/h.length; }

// --- Fonction pour diffuser la config actuelle vers HA ---
function publishConfig() {
    if (MQTT.isConnected()) {
        MQTT.publish(CONFIG.MqttGetConfigTopic, JSON.stringify(CONFIG), 0, true);
    }
}
// --- FONCTION LOG DOUBLE SORTIE (CONSOLE + MQTT) ---
function smartLog(msg) {
    if (CONFIG.Debug) print(msg); // Affichage console Shelly
    
    if (MQTT.isConnected()) {
        let logPayload = {
            id: packetCounter,
            msg: msg
        };
        // Envoi vers HA (on ne met pas le retain pour les logs texte)
        MQTT.publish(CONFIG.MqttLogTopic, JSON.stringify(logPayload), 0, false);
    }
}
// -- BOUCLE PRINCIPAL / LOGIQUE DE GESTION ---
function mainLoop() {
	// Incrémentation du compteur de cycle
    loopCounter++;
	
    // 1. Récupération état secondaire
	if(loopCounter % 6 === 0) {
		Shelly.call("HTTP.GET", { url: "http://" + CONFIG.PrimaryShellyIP + "/rpc/Shelly.GetStatus" }, 
		function(primaryRes, primaryErr, primaryErr_msg) {
			if (primaryErr !== 0) {
				if (typeof primaryFailCount === 'undefined') { 
					primaryFailCount = 0; 
				}
			
				primaryFailCount++;
				if (primaryFailCount >= 3) {
					smartLog("Erreur Sync Primaire: " + primaryErr_msg);
					primaryIsOn = false;
					primaryStatus = "OFFLINE";
				}
			} else {
				primaryFailCount = 0;
				let status = JSON.parse(primaryRes.body);
				primaryIsOn = status["switch:0"] ? status["switch:0"].output : false;
				primaryStatus = "ONLINE";
			}
		});
	}

	// 2. Lecture des sondes
    Shelly.call("Shelly.GetStatus", {}, function(result) {
        // Récupération des températures
        let wOut = result["temperature:" + CONFIG.BufferOutputId] ? result["temperature:" + CONFIG.BufferOutputId].tC : null;
        let wIn = result["temperature:" + CONFIG.BufferInputId] ? result["temperature:" + CONFIG.BufferInputId].tC : null;
        let bTop = result["temperature:" + CONFIG.BufferTempId] ? result["temperature:" + CONFIG.BufferTempId].tC : null;
        let relayStatus = result["switch:" + CONFIG.CirculatorRelayId] ? result["switch:" + CONFIG.CirculatorRelayId].output : false;

        if (wOut === null || wIn === null || bTop === null) {
            smartLog("Erreur : Sonde(s) manquante(s) dans GetStatus");
            return;
        }

        // Mise à jour des historiques (Correction pour mJS Shelly)
        waterOutHist.push(wOut); if(waterOutHist.length > maxSamples) waterOutHist.splice(0, 1);
        waterInHist.push(wIn); if(waterInHist.length > maxSamples) waterInHist.splice(0, 1);
        BufferHist.push(bTop); if(BufferHist.length > maxSamples) BufferHist.splice(0, 1);

        let avgWOut = getAvg(waterOutHist);
        let avgWIn = getAvg(waterInHist);
        let avgBuffer = getAvg(BufferHist);
        let now = Date.now() / 1000;
        let runTimeMin = isRunning ? (now - lastStartTime) / 60 : 0;
        let shouldRun = isRunning;
        let delta = avgWIn - avgWOut;

        // Détermination du seuil d'arrêt dynamique
        let dynamicStopThreshold = primaryIsOn ? CONFIG.MinBufferTempStopPrimaryOn : CONFIG.MinBufferTempStopPrimaryOff;

        // 0. SÉCURITÉ / URGENCE (PRIORITÉ ABSOLUE)
        if (isEmergencyMode) {
            lastReason = "!!! MODE URGENCE MANUEL ACTIF : CIRCULATEUR ALLUMÉ !!!";
            shouldRun = true;
        } else {
            // --- 1. LOGIQUE D'ACTIVATION (OFF -> ON) ---
            if (!isRunning) {
                // Condition "Soft Start" : On a du stock (avgWIn > avgBuffer)
                if (avgWOut >= CONFIG.MinBufferTempOutStart && avgBuffer >= CONFIG.MinBufferTempStart) {
                    // SÉCURITÉ VAMPIRISATION : Si le poêle tourne mais est plus froid que le stock, on attend
                    if (primaryIsOn && avgWIn < (avgBuffer - CONFIG.DiffSecurityAdjustementTemp)) {
                        lastReason = "Attente : Poêle plus froid que stock (In:" + avgWIn.toFixed(1) + " < Top(adjusted -" + CONFIG.DiffSecurityAdjustementTemp +"):" + (avgBuffer.toFixed(1) - CONFIG.DiffSecurityAdjustementTemp) + ")";
                    } else {
                        shouldRun = true;
                        lastReason = "Démarrage : Stock atteint  (" + avgBuffer.toFixed(1) + "°C)";
                    }
                } else {
                    lastReason = "Attente calories (Top:" + avgBuffer.toFixed(1) + "°C" + (avgBuffer.toFixed(1) < CONFIG.MinBufferTempStart ? " < " : " > ") + CONFIG.MinBufferTempStart + "°C & Out: " + avgWOut.toFixed(1) + "°C < " + CONFIG.MinBufferTempOutStart+ "°C)";
                }
            } 
            // --- 2. LOGIQUE DE MAINTIEN / ARRÊT (ON -> OFF) ---
            else {
                // Sécurité Anti-court-cycle
                if (runTimeMin < CONFIG.MinRunTimeMinutes) {
                    lastReason = "Maintien: Anti-court-cycle (" + runTimeMin.toFixed(1) + " min)";
                } 
                // Arr��t si stock épuisé
                else if (avgBuffer < dynamicStopThreshold) {
                    shouldRun = false;
                    let mode = (primaryStatus === "OFFLINE") ? "Lien perdu" : (primaryIsOn ? "Poêle ON" : "Poêle OFF");
                    lastReason = "Arrêt : Seuil atteint []" + mode + "] (" + avgBuffer.toFixed(1) + "° < " + dynamicStopThreshold + "°)";
                }
                else {
                    lastReason = "Distribution active (Stock:" + avgBuffer.toFixed(1) + "°)";
                }
            }
        }

        // --- 3. EXÉCUTION DE L'ACTION ---
        if (shouldRun !== isRunning) {
            isRunning = shouldRun;
            if (isRunning) lastStartTime = now;
            Shelly.call("Switch.Set", { id: CONFIG.CirculatorRelayId, on: isRunning });

            lastReason = "ACTION -> " + (isRunning ? "ON" : "OFF") + " | " + lastReason;
            smartLog(lastReason);
        }

        // --- ENVOI DES DONNÉES MQTT ---
        if (packetCounter > 99999) packetCounter = 0;
            let payload = {
                packet_id: packetCounter++,
                buffer_temp: avgBuffer,
                buffer_input: avgWIn,
                buffer_output: avgWOut,
                stop_threshold: dynamicStopThreshold,
                delta: delta,
                running: isRunning ? 1 : 0,
                emergency: isEmergencyMode ? 1 : 0,
                relay: relayStatus? 1 : 0,
                primary_on: primaryIsOn ? 1 : 0,
                message: lastReason
        };
		
        if (MQTT.isConnected()) {
            MQTT.publish(CONFIG.MqttDataTopic, JSON.stringify(payload), 0, true);
        }
		
		// Monitoring (Toutes les 10s) complet debug sinon condensé
        if (CONFIG.Debug) {
            smartLog("--- Monitor Secondaire ---");
            smartLog("Eau: Haut=" + avgBuffer.toFixed(1) + "° | In=" + avgWIn.toFixed(1) + "° | Out=" + avgWOut.toFixed(1) + "°");
            smartLog("Primaire=" + (primaryIsOn ? "ON" : "OFF") + " (" + primaryStatus + ") | État systéme: " + (isRunning ? "RUNNING" : "STOPPED") + " | Contacteur : " + (relayStatus? "ON" : "OFF"));
            smartLog("Seuil arrêt:" + dynamicStopThreshold + "° | Delta: " + delta.toFixed(1));
            smartLog("Compteur de packet : " + packetCounter + " | Message: " + lastReason);
        } else {
			let condensedLog = "pkt:" + packetCounter + " Out:" + avgWOut.toFixed(1) + "° In:" + avgWIn.toFixed(1) + "° | Top:" + avgBuffer.toFixed(1) + "° | Δ:" + delta.toFixed(1) + "° | Msg:" + lastReason;
			// Un petit délai de sécurité (ex: 150ms) pour laisser la pile MQTT digérer le premier paquet
			Timer.set(150, false, function() {
				smartLog(condensedLog)
			});
		}
    });
}

// --- LOGIQUE DE COMMANDE MQTT (CONTROLE IS_RUNNING) ---
MQTT.subscribe(CONFIG.MqttControlTopic, function(topic, payload) {
    let data = JSON.parse(payload);
    if (!data) return;

    if (data.hasOwnProperty("isEmergency")) {
        isEmergencyMode = !!data.isEmergency;
        if (isEmergencyMode) {
            smartLog("!!! URGENCE MANUELLE : OUVERTURE VANNE 100% !!!");
        } else {
            smartLog("Fin d'urgence manuelle, retour mode auto.");
        }
    }
    
    if (data.hasOwnProperty("isRunning"))
    {
        let runningTarget = !!data.isRunning; // Convertit en booléen pur
    
        if (runningTarget === isRunning) {
            smartLog("Commande MQTT ignorée : Le système est déjà sur " + (runningTarget ? "ON" : "OFF"));
            return;
        }

        if (runningTarget === true) {
            // --- CAS : FORÇAGE ALLUMAGE OU REPRISE DE CONTRÔLE ---
            smartLog("MQTT : Commande de REPRISE DE CONTRÔLE reçue.");
            isRunning = true;
            lastStartTime = Date.now() / 1000;
        } 
        else {
            // --- CAS : FORÇAGE ARRÊT (SÉCURITÉ OU MAINTENANCE) ---
            smartLog("MQTT : Commande d'ARRÊT FORCÉ reçue.");
        
            isRunning = false;     
            Shelly.call("Switch.Set", { id: CONFIG.CirculatorRelayId, on: false });
        
            smartLog("********** ACTION : FORÇAGE ARRÊT MQTT (Bypass immunité) **********");
            lastReason = "Arrêt manuel via MQTT (Verrou activé)";
        }
    }
});
// --- LOGIQUE DE CONFIGURATION DYNAMIQUE MQTT ---
MQTT.subscribe(CONFIG.MqttSetConfigTopic, function(topic, payload) {
    let data = JSON.parse(payload);
    if (!data) return;

    for (let key in data) {
        // On vérifie si la clé existe dans notre config initiale
        if (typeof CONFIG[key] !== 'undefined') {
            if (typeof CONFIG[key] === "number") {
                CONFIG[key] = Number(data[key]);
            } else {
                CONFIG[key] = data[key];
            }

            smartLog("MAJ CONFIG : " + key + " = " + data[key]);

            // CAS PARTICULIER : Si on change l'inertie, il faut recalculer la taille des tableaux
            if (key === "SmoothingMinutes" || key === "CheckIntervalMs") {
                maxSamples = Math.ceil((CONFIG.SmoothingMinutes * 60) / (CONFIG.CheckIntervalMs / 1000));
                smartLog("Recalcul de l'échantillonnage : " + maxSamples + " points.");
            }
        }
    }

    // Une fois les modifs faites, on renvoie la config confirmée à HA
    publishConfig();
});

// Initialisation / Lancement de la régulation
mainLoop();
Timer.set(250, false, publishConfig);
Timer.set(CONFIG.CheckIntervalMs, true, mainLoop);
print("Script Secondaire V" + SCRIPT_VERSION + " opérationnel (Mode Debug : " + (CONFIG.Debug ? "ON" : "OFF") + ")");