// CONFIGURATION VANNE 3 VOIES V2.1.3 - ADVANCED PROGRESSIVE EXTINCTION - CONDENSED LOG
let SCRIPT_VERSION = "2.1.3";
let CONFIG = {
    // --- PARAMÈTRES GÉNÉRAUX ---
    Debug: false,
    StoveWaterInputId: 100,  
    ValveWaterOutputId: 101, 
    BufferWaterInputId: 102, 
    PrimaryCirculatorIP: "192.168.0.153",
    SecondaryCirculatorIP: "192.168.0.154",

    // --- PARAMÈTRES RÉGULATION ---
    CheckIntervalMs: 9000,          
    TargetTemp: 65.0,                
    SafetyTemp: 60.0, 
    MinAllowedIndex: 1,
    Steps: [0, 25, 30, 33, 36, 39, 42, 45, 50, 55, 60, 65, 83, 100],
    MinMoveIntervalMin: 3,
    InitialJumpIndex: 5,
	
	// --- PARAMÈTRES PALIERS & REPRISES (Nouveaux) ---
    ExtinctionStep1Index: 12,       // Index pour l'extinction palier 1 (~83%)
    ExtinctionStep2Index: 10,       // Index pour l'extinction palier 2 (~60%)
	ExtinctionStep3Index: 7,        // Index pour l'extinction palier 2 (~45%)
	ExtinctionStep4Index: 1,        // Index pour l'extinction palier 4 (~25%)
    JumpIndexHot: 12,        		// Index de saut si eau très chaude à la reprise (~83%)
    JumpIndexWarm: 8,        		// Index de saut si eau tiède à la reprise (~50%)
    
    // --- HA MQTT MONITORING ---
    MqttDataTopic: "shelly/valve/monitoring",
    MqttLogTopic: "shelly/valve/debuglog",

    // --- HA MQTT CONTROL ---
    MqttGetConfigTopic: "shelly/valve/config/get",
    MqttSetConfigTopic: "shelly/valve/config/set",
    MqttControlTopic: "shelly/valve/control",
};

// --- VARIABLES D'ÉTAT ---
let currentStepIndex = CONFIG.Steps.length - 1;
let packetCounter = 0;
let loopCounter = 0; // Compteur pour alterner les requêtes non urgentes
let isRunning = false; let isEmergencyMode = false;
let primaryIsOn = false; let secondaryIsOn = false;
let remoteStatus = "OFFLINE";
let lastReason = "Script Démaré";
let lastMoveTime = 0;
let lastWaterOutTemp = 0;
let realPosFromShelly = 0;
let extinctionStep = 0; // Stocke l'étape d'extinction reçue du primaire (0, 1 ou 2)
let mainTimer;
let primaryFailCount = 0; // Compteur d'échecs consécutifs réseau primaire
let isLoopBusy = false;   // Verrou anti-empilement mJS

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

// --- FONCTION DE MISE A JOUR DE LA POSITION DE LA VANNE ---
function updateValve(newStepIndex, reason, isSafety) {
    lastReason = reason;
    if (newStepIndex === currentStepIndex) return;

    // --- LOGIQUE DE VERROU (Anti-oscillation) ---
    let now = Date.now() / 1000;
    let elapsedMin = (now - lastMoveTime) / 60;

    // On autorise le mouvement seulement si le délai est passé
    // OU si c'est une fermeture de sécurité (Circulateur OFF, isSafety)
    if (!isSafety && elapsedMin < CONFIG.MinMoveIntervalMin) {
        lastReason = "Move ignored(regulation): " + elapsedMin.toFixed(1) + "min/" + CONFIG.MinMoveIntervalMin + "min, Water Out: " + lastWaterOutTemp;
        smartLog(lastReason);
        return;
    }
  
    currentStepIndex = newStepIndex;
    lastMoveTime = now;
    let targetPos = CONFIG.Steps[currentStepIndex];
    
    smartLog("==> ACTION : Passage Palier " + currentStepIndex + " (" + targetPos + "%) | " + reason);
    Shelly.call("Cover.GoToPosition", { id: 0, pos: targetPos });
}

// --- FONCTION DE CALIBRAGE AU DÉMARRAGE ---
function syncInitialPosition() {
    smartLog("Démarrage de la procédure de synchronisation...");

    // 1. Récupération état informatif
    Shelly.call("HTTP.GET", { url: "http://" + CONFIG.SecondaryCirculatorIP + "/rpc/Switch.GetStatus?id=0" }, 
    function(initSecRes, initSecErr) { 
        if(initSecErr === 0 && initSecRes) secondaryIsOn = JSON.parse(initSecRes.body).output; 
    });

    // 2. On récupère d'abord l'état du circulateur pour éviter le faux "OFF" au départ
    Shelly.call("HTTP.GET", { url: "http://" + CONFIG.PrimaryCirculatorIP + "/rpc/Shelly.GetStatus" }, 
	function(initPriRes, initPriErr) {
        if (initPriErr === 0) {
            let status = JSON.parse(initPriRes.body);
            primaryIsOn = status["switch:0"] ? status["switch:0"].output : false;
            remoteStatus = primaryIsOn ? "ON" : "OFF";
            smartLog("État circulateur initial récupéré : " + remoteStatus);
        } else {
            smartLog("Echec lecture circulateur, maintien sécurité primaryIsOn=false");
        }

        // 3. Ensuite on récupère la position de la vanne
        Shelly.call("Cover.GetStatus", { id: 0 }, function(initCoverRes) {
            if (initCoverRes) {
                realPosFromShelly = initCoverRes.current_pos;
                let closestStep = 0;
                let minDiff = 100;

                for (let i = 0; i < CONFIG.Steps.length; i++) {
                    let diff = Math.abs(CONFIG.Steps[i] - realPosFromShelly);
                    if (diff < minDiff) {
                        minDiff = diff;
                        closestStep = i;
                    }
                }
                
                currentStepIndex = closestStep;
                lastMoveTime = Date.now() / 1000;
                smartLog("Position initiale synchronisée : " + realPosFromShelly + "% -> Palier " + currentStepIndex + " (" + CONFIG.Steps[currentStepIndex] + "%)");
                
                // 3. SEULEMENT MAINTENANT on lance la boucle
                smartLog("Lancement du cycle de régulation (Toutes les " + (CONFIG.CheckIntervalMs/1000) + "s)");
            } else {
                smartLog("Erreur synchro vanne : Palier par défaut " + currentStepIndex + " (100%)");
            }
            
            // 3. Lancement de la boucle seulement quand tout est prêt
            isRunning = true;
            Timer.set(CONFIG.CheckIntervalMs, false, mainLoop);
            smartLog("Automate de régulation lancé.");
        });
    });
}

// --- FONCTION DE TRAITEMENT DES PALIER D'EXTINCTION ---
function processExtinctionStep(step) {
	// Sélection du bon index selon l'étape
	let targetStepIndex = 11
	let stepLabel = "Extinction inconnue";
	
	switch(step) {
		case 1:
			targetStepIndex = CONFIG.ExtinctionStep1Index;
			stepLabel = "Extinction Palier 1";
			break;
		case 2:
			targetStepIndex = CONFIG.ExtinctionStep2Index;
			stepLabel = "Extinction Palier 2";
			break;
		case 3:
			targetStepIndex = CONFIG.ExtinctionStep3Index;
			stepLabel = "Extinction Palier 3";
			break;
		case 4:
			targetStepIndex = CONFIG.ExtinctionStep4Index;
			stepLabel = "Extinction Palier 4";
			break;
		default:
			smartLog("==>>> Extinction step non géré ! <<<===");
			break;
	}
	
	// SÉCURITÉ ANTI-OUVERTURE : Si la vanne est déjà plus fermée que la consigne du palier, on ne l'ouvre pas
	if (currentStepIndex < targetStepIndex) {
		targetStepIndex = currentStepIndex;
		lastReason = stepLabel + " ignoré (Vanne déjà plus fermée à " + CONFIG.Steps[currentStepIndex] + "%)";
	} else {
		lastReason = stepLabel + " actif -> Position cible " + CONFIG.Steps[targetStepIndex] + "%";
	}
	updateValve(targetStepIndex, stepLabel, false);
}

// --- BOUCLE PRINCIPALE / LOGIQUE DE GESTION ---
function mainLoop() {
    // SÉCURITÉ ANTI-EMPILEMENT MJS : Si un cycle est déjà en cours, on ignore ce déclenchement
    if (isLoopBusy || !isRunning) 
		return;
    isLoopBusy = true;

	// Incrémentation du compteur de cycle
    loopCounter++;

    // 1. Récupération état secondaire
    Shelly.call("HTTP.GET", { url: "http://" + CONFIG.SecondaryCirculatorIP + "/rpc/Switch.GetStatus?id=0" }, 
    function(secondaryRes, secondaryErr) { 
        if(secondaryErr === 0 && secondaryRes) secondaryIsOn = JSON.parse(secondaryRes.body).output; 

        // 2. Enchaînement propre avec le primaire après la réponse du secondaire
        Shelly.call("HTTP.GET", { url: "http://" + CONFIG.PrimaryCirculatorIP + "/rpc/Shelly.GetStatus" },  
		function(primaryRes, primaryErr) {
            if (primaryErr !== 0) {
				if (typeof primaryFailCount === 'undefined') { 
					primaryFailCount = 0; 
				}
				
                primaryFailCount++;
                if (primaryFailCount >= 3) {
                    smartLog("Lien perdu avec le shelly primary (3 échecs consécutifs)");
					primaryIsOn = null; 
					remoteStatus = "OFFLINE";
					extinctionStep = 0; 
                }
            } else {
                primaryFailCount = 0;
                let status = JSON.parse(primaryRes.body);
                primaryIsOn = status["switch:0"] ? status["switch:0"].output : false;
                remoteStatus = primaryIsOn ? "ON" : "OFF";
            }

            // 3. Enchainement avec la récupération de l'étape d'extinction (ID 200) - Uniquement UNE FOIS SUR DEUX (toutes les 20s) 
            let fetchExtinction = function(nextCallback) {
                if (loopCounter % 2 === 0 && remoteStatus !== "OFFLINE") {
                    Shelly.call("HTTP.GET", { url: "http://" + CONFIG.PrimaryCirculatorIP + "/rpc/Number.GetStatus?id=200" },
                    function(numRes, numErr) {
                        if (numErr === 0 && numRes && numRes.body) {
                            let numData = JSON.parse(numRes.body);
                            if (typeof numData.value !== "undefined") { 
                              extinctionStep = numData.value;
                            }
                        }
                        nextCallback();
                    });
                } else {
                    if (remoteStatus === "OFFLINE") { 
						extinctionStep = 0; 
					}
                    nextCallback();
                }
            };

            // 4. Enchaînement avec la SYNCHRONISATION DE LA POSITION RÉELLE DE LA VANNE
            fetchExtinction(function() {
                Shelly.call("Cover.GetStatus", { id: 0 }, function(cover) {
                    if (cover) {
						// 1. MAJ INCONDITIONNELLE : On récupère la vraie position même en mouvement pour le MQTT
                        realPosFromShelly = cover.current_pos;
						
						// 2. RECALIBRAGE LOGIQUE : Seulement à l'arrêt ("stopped", "open", "closed")
						// (Pour éviter que le script n'interrompe son propre mouvement en cours)
                        if (cover.state !== "opening" && cover.state !== "closing") {
                            let closestStep = 0;
                            let minDiff = 100;
							
							// On cherche le palier le plus proche de la position reelle
                            for (let i = 0; i < CONFIG.Steps.length; i++) {
                                let diff = Math.abs(CONFIG.Steps[i] - realPosFromShelly);
                                if (diff < minDiff) { 
									minDiff = diff; 
									closestStep = i; 
								}
                            }
							
							// Si décalage détecté, on recale l'index sans déclencher de mouvement immédiat
                            if (closestStep !== currentStepIndex) {
								smartLog("Sync Manuelle détectée : " + CONFIG.Steps[currentStepIndex] + "% -> " + realPosFromShelly + "% (Palier " + closestStep + ")");
                                currentStepIndex = closestStep;
                                lastMoveTime = Date.now() / 1000;
                            }
                        }
                    }

                    // 5. Récupération des températures locales et application de la régulation
                    Shelly.call("Shelly.GetStatus", {}, function(result) {
                        let tempStoveIn = result["temperature:" + CONFIG.StoveWaterInputId] ? result["temperature:" + CONFIG.StoveWaterInputId].tC : null;
                        let tempBufferIn = result["temperature:" + CONFIG.BufferWaterInputId] ? result["temperature:" + CONFIG.BufferWaterInputId].tC : null;
                        let tempValveOut = result["temperature:" + CONFIG.ValveWaterOutputId] ? result["temperature:" + CONFIG.ValveWaterOutputId].tC : null;

                        if (tempStoveIn === null || tempBufferIn === null || tempValveOut === null) {
							smartLog("Erreur : Sonde(s) manquante(s) dans GetStatus");
							return;
						}
						
						// --- MAJ GLOBAL VARIABLE ---
                        lastWaterOutTemp = tempValveOut;
						
                        // --- LOGIQUE DE DÉCISION FAIL-SAFE & PALIERS ---
                        if (remoteStatus === "OFFLINE" || isEmergencyMode) {
                            if (isEmergencyMode) {
                                updateValve(CONFIG.Steps.length - 1, "!!! URGENCE MANUEL : 100% !!!", true);
                            }
							// SÉCURITÉ INTELLIGENTE : Si lien perdu...
							else if (tempStoveIn > CONFIG.TargetTemp) {
								// ... et poêle CHAUD : On ouvre (Sécurité surchauffe)
                                updateValve(CONFIG.Steps.length - 1, "SÉCURITÉ : Lien perdu + Chaud", true);
                            } 
							else {
								// ... et poêle FROID : On ferme (Protection thermosiphon)
                                updateValve(0, "SÉCURITÉ : Lien perdu + Froid", true);
                            }
                        } 
						else if (!primaryIsOn) {
							// CIRCULATEUR OFF : Fermeture 0% (Protection thermosiphon)
                            updateValve(0, "Circulateur OFF => Thermosiphon", true);
                        }
						// --- GESTION DES PALIERS D'EXTINCTION PROGRESSIVE DU PRIMAIRE ---	
						else if(extinctionStep >= 1 && extinctionStep <= 4) {
							processExtinctionStep(extinctionStep);
						}
						// --- SORTIE D'EXTINCTION / REPRISE DE FEU ---
						else if (extinctionStep === 0) {
                            // Si on vient de quitter une phase d'extinction (on le sait si notre dernier état enregistré n'était pas 0, 
						    // ou alors on applique un test de réveil si la vanne est anormalement basse alors que l'eau est chaude).
							
						    // Exemple de logique de réveil basée sur la température de l'eau :
						    if (tempBufferIn >= 65.0 && currentStepIndex < CONFIG.JumpIndexHot) {
							    // Eau très chaude à la reprise : On saute directement vers un palier haut (ex: index 10 ou 9 -> ~83%)
							    let jumpIndex = CONFIG.JumpIndexHot;
							    updateValve(jumpIndex, "REPRISE DE FEU : Eau chaude (" + tempValveOut.toFixed(1) + "°), réveil direct Palier " + jumpIndex, true);
						    } 
						    else if (tempBufferIn >= 55.0 && currentStepIndex < CONFIG.JumpIndexWarm) {
							    // Eau tiède/chaude : On réveille à un palier intermédiaire (ex: index 6 -> 50%)
							    let jumpIndex = CONFIG.JumpIndexWarm;
							    updateValve(jumpIndex, "REPRISE DE FEU : Eau tiède (" + tempValveOut.toFixed(1) + "°), réveil direct Palier " + jumpIndex, true);
						    } 
						    else {
							    // --- RÉGULATION ACTIVE (Circulateur ON) ---
							    // A. Sortie du mode 0% vers le minimum (InitialJumpIndex) quand la température minimun(55°) est atteinte
							    if (currentStepIndex < CONFIG.MinAllowedIndex) {
								    if (tempValveOut >= CONFIG.TargetTemp) {
									    updateValve(CONFIG.InitialJumpIndex, "Ouverture initiale (" + CONFIG.Steps[CONFIG.InitialJumpIndex] + "%)", false);
								    } else {
									    lastReason = "Chauffe en cours (Maintien 0%) | Actuel: " + tempValveOut.toFixed(1) + "°";
								    }
							    } 
							    else {
								    // B. Hausse Température
								    if (tempValveOut >= CONFIG.TargetTemp && currentStepIndex < (CONFIG.Steps.length - 1)) {
									    updateValve(currentStepIndex + 1, "Hausse Température (" + tempValveOut.toFixed(1) + "°)", false);
								    }
								    // C. Baisse Température (avec plancher minimum - palier 1)
								    else if (tempValveOut < CONFIG.SafetyTemp) {
									    if (currentStepIndex > CONFIG.MinAllowedIndex) {
										    updateValve(currentStepIndex - 1, "Baisse Température (" + tempValveOut.toFixed(1) + "°)", false);
									    } else {
										    lastReason = "Maintien plancher opérationnel (" + CONFIG.Steps[CONFIG.MinAllowedIndex] + "%)";
									    }
								    } else {
									    lastReason = "Régulation OK | Vanne: " + CONFIG.Steps[currentStepIndex] + "% | Water out: " + tempValveOut.toFixed(1) + "°";
								    }
							    }
						    }
                        }
		
						// --- EXPORT MQTT ---
						if (packetCounter > 99999) packetCounter = 0;
						let dataPayload = {
						    packet_Id: packetCounter++,
						    stove_In: tempStoveIn,      
						    buffer_In: tempBufferIn,    
						    valve_Out: tempValveOut,
						    valve_Pos: CONFIG.Steps[currentStepIndex],
						    valve_real_pos: realPosFromShelly,
						    valve_step_index: currentStepIndex,   
						    valve_steps_list: CONFIG.Steps,       
						    circulator: remoteStatus,
						    running: isRunning ? 1 : 0,
						    emergency: isEmergencyMode ? 1 : 0,
						    extinction_step: extinctionStep,
						    primary_on: primaryIsOn ? "ON" : "OFF",
						    secondary_on: secondaryIsOn ? "ON" : "OFF",
						    message: lastReason
						};
		
						if (MQTT.isConnected()) {
						    MQTT.publish(CONFIG.MqttDataTopic, JSON.stringify(dataPayload), 0, true);
						}
						
						// Monitoring (Toutes les 10s) complet debug sinon condensé
						if (CONFIG.Debug) {
						    smartLog("--- Monitor vanne 3 voies ---");
						    smartLog("Eau : Stove=" + tempStoveIn + "° | Buffer=" + tempBufferIn + "° | Out=" + tempValveOut + "°");
						    smartLog("Vanne: " + CONFIG.Steps[currentStepIndex] + "% (Step " + currentStepIndex + ") | Extinction Step: " + extinctionStep);
						    smartLog("Circulateur Primaire : " + remoteStatus + " | Circulateur Secondaire : " + (secondaryIsOn ? "ON" : "OFF"));
						    smartLog("Compteur de packet : " + packetCounter + " | Message: " + lastReason);
						} else {
							let condensedLog = "pkt:" + packetCounter + " Out:" + tempValveOut.toFixed(1) + "° Stove:" + tempStoveIn.toFixed(1) + "° | Buffer:" + tempBufferIn.toFixed(1) + "° | Pos:" + CONFIG.Steps[currentStepIndex] + "% | Msg:" + lastReason;
							// Un petit délai de sécurité (ex: 150ms) pour laisser la pile MQTT digérer le premier paquet
							Timer.set(150, false, function() {
								smartLog(condensedLog)
							});
						}

                        // LIBÉRATION DU VERROU ET PROGRAMMATION DU PROCHAIN CYCLE
                        isLoopBusy = false;
                        if (isRunning) {
                            Timer.set(CONFIG.CheckIntervalMs, false, mainLoop);
                        }      
                    });
                });
            });
        });
    });
}

// --- LOGIQUE DE COMMANDE MQTT (Reset pour resync) ---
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
    
    if(data.hasOwnProperty("isRunning"))
    {
        let runningTarget = !!data.isRunning; // Convertit en booléen pur
        if (runningTarget) {
            smartLog("Commande MQTT ignorée : Valeur non valide pour resynchronisation");
            return;
        }

        smartLog("********** ACTION : FORÇAGE RESYNC MQTT **********");
        lastReason = "Resync manuel via MQTT";

        isRunning = false;
        isLoopBusy = false; // On libère le verrou
        Timer.clear(mainTimer); // Arrêt de la boucle principale
        Timer.set(250, false, publishConfig);
        mainTimer = Timer.set(250, false, function() {
            syncInitialPosition();    
        });
    }
});

// --- LOGIQUE DE CONFIGURATION DYNAMIQUE MQTT ---
MQTT.subscribe(CONFIG.MqttSetConfigTopic, function(topic, payload) {
    let data = JSON.parse(payload);
    if (!data) return;

    for (let key in data) {
        // On vérifie si la clé existe dans notre config initiale
        if (typeof CONFIG[key] !== 'undefined') {
            // Gestion spécifique si c'est un tableau (ex: le tableau des Steps)
            if (Array.isArray(CONFIG[key])) {
                CONFIG[key] = data[key];
                smartLog("MAJ CONFIG (Tableau) : " + key + " mis à jour");
            }
            else if (typeof CONFIG[key] === "number") {
                CONFIG[key] = Number(data[key]);
                smartLog("MAJ CONFIG : " + key + " = " + data[key]);
            } else {
                CONFIG[key] = data[key];
                smartLog("MAJ CONFIG : " + key + " = " + data[key]);
            }
            smartLog("MAJ CONFIG : " + key + " = " + data[key]);
			
			// Pour le moment la vanne ne fait pas d'average.
            // CAS PARTICULIER : Si on change l'inertie, il faut recalculer la taille des tableaux
            //if (key === "SmoothingMinutes" || key === "CheckIntervalMs") {
            //    maxSamples = Math.ceil((CONFIG.SmoothingMinutes * 60) / (CONFIG.CheckIntervalMs / 1000));
            //    smartLog("Recalcul de l'échantillonnage : " + maxSamples + " points.");
            //}
        }
    }

    // Une fois les modifs faites, on renvoie la config confirmée à HA
    publishConfig();
});

// Initialisation / Lancement de la régulation
Timer.set(250, false, publishConfig);
mainTimer = Timer.set(250, false, function() {
    syncInitialPosition();    
});
print("Script V3V V" + SCRIPT_VERSION + " opérationnel (Mode Debug : " + (CONFIG.Debug ? "ON" : "OFF") + ")");