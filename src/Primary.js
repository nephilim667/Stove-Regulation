// SCRIPT PRIMARY - BUG FIXES / OPTIMISATIONS / ATOMIC MQTT VALIDATION
// --- VERSION DU SCRIPT ---
let SCRIPT_VERSION = "2.1.3";
// --- PLAFOND INTERNE DU SEUIL CRITIQUE ---
let CRITICAL_WATER_TEMP_MAX = 95.0;
// --- VALEUR INVALIDE POUR L'ÉTAPE D'EXTINCTION ---
let INVALID_EXTINCTION_STEP = -99;
let CONFIG = {
    // --- PARAMÈTRES GÉNÉRAUX ---
    Debug: false,                               // Active/Désactive les logs détaillés
    WaterOutputId: 102,                         // "Stove output temp"
    WaterInputId: 100,                          // "Stove input temp"
    StoveBodyId: 101,                           // "Stove temp" (Corps/Pierre)
    CirculatorRelayId: 0,
    SecondaryShellyIP: "192.168.0.154",

    // --- CONTRÔLE MANUEL ---
    ManualOverrideMinutes: 30,

    // --- DIAGNOSTIC ÉLECTRIQUE DU CIRCULATEUR ---
    PowerDetectionThresholdW: 0,
    PowerFaultDelayMs: 20000,

    // --- ANALYSE DE TENDANCE (Pierre ollaire) ---
    SmoothingSeconds: 180,                      // Lissage de 60 à 300 s, par pas de 10 s       
    CheckIntervalMs: 10000,    
    HeatingSlopeThreshold: 0.3,
    VeryFastHeatingCoef: 1.66,
    StartupBodyTemp: 35.0,
    EmergencyWaterTemp: 75.0,                   // Seuil de temperature pour déclencher une alerte d'urgence (surchauffe possible)
    CriticalWaterTemp: CRITICAL_WATER_TEMP_MAX, // Seuil critique sur température brute
    CriticalWaterHysteresis: 5.0,               // Hystérésis de sortie d'urgence critique (°C)

    // --- SEUILS DELTA (Eau) ---
    DynActivationDelta: 11.0,
    StdActivationDelta: 7.5,
    EmergencyDelta: 13.0,

    // ---PROTECTION DÉMARRAGE  Anti oscillation ---
    MinRunTimeMinutes: 30,                      // Immunité anti-oscillation
    EmergencyRuntimeMinute: 10,                 // Immunité d'urgence, sert de fenetre d'observation
    MinimumGainValue: 1.0,
    MinWaterDeltaForStart: 1.5,                 // Pour eviter les redemarrage du circulateur quand on nettoie (convection, peu de braise, etc)

    // --- OPTIMISATION ALLUMAGE ---
    MinBodyDiff: 5.0,
    MinSlopeThresholdForDelta: 0.3,

    // --- OPTIMISATION EXTINCTION ---
    MaxStabilityMinutes: 20,                    // Durée max de stagnation avant debut du process d'extinction
    ExtinctionStep1TimeMin: 10,                 // Durée du palier 1
    ExtinctionStep2TimeMin: 10,                 // Durée du palier 2
	ExtinctionStep3TimeMin: 10,                 // Durée du palier 3
    ExtinctionStep4TimeMin: 10,                 // Durée du palier 4
    StabilityMinDelta: 5.5,                     // En dessous de ce delta, on commence a compter (+threshold)
    StabilitySlopeThreshold: 0.3,               // En dessous de cette pente du corp, on commence à compter (+delta)
    StabilityDeltaThreshold: 0.5,               // En dessous de cette pente de Delta, on commence à compter (+corp)
    DeltaRecoveryThreshold: 0.3,                // Si la pense de Delta remonte de +0.3°, on annule l'extinction

    // --- SYNCHRONISATION SECONDAIRE ---
    SecondaryPollCycles: 6,
    SecondaryFailLimit: 3,

    // --- JOURNALISATION MQTT ---
    LogDelayMs: 150,
    ConfigPublishDelayMs: 250,
    PacketCounterMax: 99999,

    // --- COMPOSANTS VIRTUELS ---
    StepComponentId: 200,

    // --- HA MQTT MONITORING ---
    MqttDataTopic: "shelly/stove/monitoring",
    MqttLogTopic: "shelly/stove/debuglog",

    // --- HA MQTT CONTROL ---
    MqttGetConfigTopic: "shelly/stove/config/get",
    MqttSetConfigTopic: "shelly/stove/config/set",
    MqttControlTopic: "shelly/stove/control",
};

// --- CLASSIFICATION DES PARAMÈTRES DE CONFIGURATION ---
let CONFIG_ACCESS = {
    LOCAL: 0,
    DYNAMIC: 1,
    REINIT: 2
};

// --- PARAMÈTRES NON MODIFIABLES PAR MQTT ---
let LOCAL_CONFIG = {
    WaterOutputId: true,
    WaterInputId: true,
    StoveBodyId: true,
    CirculatorRelayId: true,
    SecondaryShellyIP: true,
    StepComponentId: true,

    MqttDataTopic: true,
    MqttLogTopic: true,
    MqttGetConfigTopic: true,
    MqttSetConfigTopic: true,
    MqttControlTopic: true
};

// --- PARAMÈTRES NÉCESSITANT UNE RÉINITIALISATION ---
let REINIT_CONFIG = {
    SmoothingSeconds: true,
    CheckIntervalMs: true
};

// --- VALIDITÉ DE LA FENÊTRE THERMIQUE ---
let lastThermalCycle = -1;
let thermalSamples = 0;
let acquisitionFault = false;                                               // Défaut d'acquisition actif ou récupération en cours

// --- VARIABLES D'ÉTAT ---
let waterOutHist = []; let waterInHist = []; let bodyHist = [];
let isRunning = false;       				                                // État logique du moteur de régulation primaire
let secondaryIsOn = false;   				                                // Dernier état connu du circulateur secondaire
let packetCounter = 0;
let currentPacketId = 0;
let loopCounter = 0; 						                                // Compteur pour alterner les requêtes non urgentes
let maxSamples = Math.ceil((CONFIG.SmoothingSeconds * 1000) / CONFIG.CheckIntervalMs);
let smoothingMinutes = (maxSamples - 1) * CONFIG.CheckIntervalMs / 60000;   // Durée théorique entre les deux échantillons extrêmes (N-1 intervalles)
let lastStartTime = 0;                                                      // Début du cycle logique de régulation (secondes)
let lastReason = "Script Démarré";			                                // Trace de la dernière decision du script
let cycleReason = "";						                                // Trace de la décision courante
let stabilityCounterMs = 0;                                                 // Compteur pour l'extinction anticipée
let isExtinguished = false;                                                 // Verrou après extinction anticipée
let isEmergency = false;                                                    // Urgence automatique calculée par le moteur
let criticalOutletActive = false;                                           // Seuil critique atteint sur le départ brut
let baseDeltaForStability = 0;                                              // Capture le delta en debut d'observation
let currentStabMin = 0;
let lastExtinctionStep = INVALID_EXTINCTION_STEP;				            // Variable globale pour mémoriser le dernier step appliqué
let extinctionStep = 0;                                                     // 0 = Normal / Feu actif, 1 => N / Palier N actif
let extinctionTimerMs = 0;                                                  // Chronomètre pour les paliers
let secondaryFailCount = 0; 				                                // Compteur d'échecs consécutifs réseau secondaire
let configPublishTimer = null;				                                // Timer pour la publication du paquet MQTT pour la configuration

// --- GESTION DU CONTRÔLE MANUEL ---
let isManualEmergency = false;                                              // Urgence manuelle demandée par MQTT
let manualOverrideUntilMs = 0;
let manualOverrideRevision = 0;

// --- SUIVI DES COMMANDES RPC DU CIRCULATEUR ---
let relayCommandPending = false;
let relayCommandTarget = null;
let relayCommandSequence = 0;
let relayCommandTimestamp = 0;
let relayCommandError = false;
let relayCommandErrorCode = 0;

// --- OBSERVATION ET RÉCONCILIATION DU RELAIS ---
let relayReadCycle = 0;
let relayReadSequence = -1;
let relayObserved = null;
let relaySource = null;
let relayErrors = null;
let relayDeviceError = null;
let relayMatchedSequence = -1;
let overdueObservationCount = 0;
let overdueFirstReadMs = 0;
let overdueLastReadMs = 0;

// --- RÉCONCILIATION DES URGENCES ---
let emergencyRetryUsed = false;
let retryStorageValid = false;
let retryRecoverySinceMs = null;

// --- MÉMORISATION DU DÉFAUT MATÉRIEL ---
let deviceFaultLatched = null;
let deviceFaultRevision = 0;
let deviceStorageValid = false;
let deviceReadClear = false;

// --- MÉMORISATION DU DERNIER DIAGNOSTIC JOURNALISÉ ---
let lastRelayDiagnostic = null;
let lastLoggedOutput = null;
let lastLoggedSource = null;
let relayLogPending = false;

// --- DIAGNOSTIC ÉLECTRIQUE ---
let powerDiagnostic = "UNKNOWN";
let powerFaultCandidate = null;
let powerFaultSinceMs = null;
let powerFaultActive = null;

// --- MÉMORISATION DU DÉFAUT ÉLECTRIQUE ---
let powerFaultLatched = null;
let powerFaultRevision = 0;
let powerStorageValid = false;

// --- JOURNALISATION DU DIAGNOSTIC ÉLECTRIQUE ---
let lastPowerDiagnostic = null;

let secondaryValid = false;					                                // Communication avec le secondaire valide
let secondaryPending = false;				                                // Communication avec le secondaire en attente

// --- CRÉATION DYNAMIQUE DU COMPOSANT VIRTUEL AU DÉMARRAGE ---
Shelly.call("Virtual.Add", { type: "number", id: CONFIG.StepComponentId }, function (res, error_code, error_msg) {
    if (error_code === 0)
        smartLog("Composant virtuel number:" + CONFIG.StepComponentId + " créé avec succès.");
    else
        smartLog("Info composant " + CONFIG.StepComponentId + " : " + error_msg);
});

function getAvg(h) { if(!h.length) return null; let s=0; for(let i=0; i<h.length; i++) s+=h[i]; return s/h.length; }
function getSlope(h) { if(h.length < maxSamples) return null; return (h[h.length-1] - h[0]) / smoothingMinutes; }

// --- Fonction de test de cohérence du payload JSON ---
function parseJsonSafe(payload) {
    try {
        let data = JSON.parse(payload);
        if (data !== null && typeof data === "object") return data;
    } catch (exception) {
        smartLog("Erreur JSON : " + exception);
    }

    return null;
}

// --- DÉTERMINATION DU MODE D'ACCÈS À UN PARAMÈTRE ---
function getConfigAccess(key) {
    if (!CONFIG.hasOwnProperty(key)) return CONFIG_ACCESS.LOCAL;
    if (LOCAL_CONFIG.hasOwnProperty(key)) return CONFIG_ACCESS.LOCAL;
    if (REINIT_CONFIG.hasOwnProperty(key)) return CONFIG_ACCESS.REINIT;

    return CONFIG_ACCESS.DYNAMIC;
}

// --- Fonction de diffusion de la configuration avec timer
function scheduleConfigPublish() {
    if (configPublishTimer !== null)
        Timer.clear(configPublishTimer);

    configPublishTimer = Timer.set(CONFIG.ConfigPublishDelayMs, false, publishConfig);
}

// --- Fonction pour diffuser la config actuelle vers HA ---
function publishConfig() {
	configPublishTimer = null;
    if (MQTT.isConnected())
        MQTT.publish(CONFIG.MqttGetConfigTopic, JSON.stringify(CONFIG), 0, true);
}

// --- GESTION DES REFUS DE CONFIGURATION MQTT ---
function rejectConfig(reason) {
    smartLog("CONFIG REFUSÉE : " + reason);
    scheduleConfigPublish();
    return false;
}

// --- VALIDATION D'UNE VALEUR NUMÉRIQUE ---
function isValidNumber(value) {
    return typeof value === "number" && value - value === 0;
}

// --- VALIDATION D'UN ENTIER STRICTEMENT POSITIF ---
function isPositiveInteger(value) {
    return isValidNumber(value) && value > 0 && Math.floor(value) === value;
}

// --- NORMALISATION DES TYPES DE CONFIGURATION ---
function normalizeConfigValue(key, value) {
    let expectedType = typeof CONFIG[key];
    if (expectedType === "number") {
        if (typeof value === "string") {
            try {
                value = JSON.parse(value);
            } catch (exception) {
                return null;
            }
        }

        if (!isValidNumber(value)) return null;
        return value;
    }

    if (expectedType === "boolean") {
        if (typeof value !== "boolean") return null;
        return value;
    }
	
    return null;
}

// --- VALIDATION DES DROITS D'ACCÈS MQTT ---
function validateConfigAccess(key) {
    if (!CONFIG.hasOwnProperty(key)) return rejectConfig("Paramètre inconnu : " + key);

    let access = getConfigAccess(key);
    if (access === CONFIG_ACCESS.LOCAL) return rejectConfig("Paramètre local protégé : " + key);
    if (access === CONFIG_ACCESS.REINIT) return rejectConfig("Réinitialisation requise : " + key);

    return true;
}

// --- VALIDATION DES PLAGES DE CONFIGURATION ---
function validateConfigRange(key, value) {

    switch (key) {
        // --- DURÉE DU CONTRÔLE MANUEL ---
        case "ManualOverrideMinutes":
            if (!isPositiveInteger(value) || !isValidNumber(value * 60000))
                return rejectConfig("Durée du contrôle manuel invalide");
        break;

        // --- ENTIERS STRICTEMENT POSITIFS ---
        case "PowerFaultDelayMs":
        case "SecondaryPollCycles":
        case "SecondaryFailLimit":
        case "LogDelayMs":
        case "ConfigPublishDelayMs":
        case "PacketCounterMax":
        case "CheckIntervalMs":
            if (!isPositiveInteger(value))
                return rejectConfig(key + " doit être un entier positif");
            break;

        // --- FENÊTRE DE LISSAGE ---
        case "SmoothingSeconds":
            if (!isPositiveInteger(value) || value < 60 || value > 300 || value % 10 !== 0)
                return rejectConfig("SmoothingSeconds doit être compris entre 60 et 300 par pas de 10 secondes");
            break;
		
		// --- ALLUMAGE ET DÉTECTION DE CHAUFFE ---
        case "HeatingSlopeThreshold":
        case "VeryFastHeatingCoef":
        case "StartupBodyTemp":
        case "MinimumGainValue":
		case "MinRunTimeMinutes":
        case "MinWaterDeltaForStart":
        case "MinBodyDiff":
        case "MinSlopeThresholdForDelta":
		case "EmergencyRuntimeMinute":

        // --- RÉGULATION HYDRAULIQUE ---
        case "EmergencyWaterTemp":
        case "DynActivationDelta":
        case "StdActivationDelta":
        case "EmergencyDelta":

        // --- DÉTECTION D'EXTINCTION ---
        case "ExtinctionStep1TimeMin":
        case "ExtinctionStep2TimeMin":
        case "ExtinctionStep3TimeMin":
        case "ExtinctionStep4TimeMin":
        case "StabilityMinDelta":
		case "MaxStabilityMinutes":
        case "StabilitySlopeThreshold":
        case "StabilityDeltaThreshold":
        case "DeltaRecoveryThreshold":
        case "CriticalWaterHysteresis":
            if (!isValidNumber(value) || value <= 0)
                return rejectConfig(key + " doit être supérieur à zéro");
            break;

        // --- TEMPÉRATURE CRITIQUE BRUTE ---
        case "CriticalWaterTemp":
            if (!isValidNumber(value) || value <= 0 || value > CRITICAL_WATER_TEMP_MAX)
                return rejectConfig(key + " doit être strictement positif et inférieur ou égal à " + CRITICAL_WATER_TEMP_MAX);
            break;

        // --- SEUIL DE DÉTECTION ÉLECTRIQUE ---
        case "PowerDetectionThresholdW":
            if (!isValidNumber(value) || value < 0)
                return rejectConfig(key + " doit être supérieur ou égal à zéro");
            break;

        // --- PARAMÈTRES BOOLÉENS ---
        case "Debug":
			if (typeof value !== "boolean")
				return rejectConfig(key + " doit être un booléen");
			break;

        // --- REFUS PAR DÉFAUT DES PARAMÈTRES NON CLASSIFIÉS ---
        default:
            return rejectConfig("Plage non définie : " + key);
    }
	
    return true;
}

// --- LECTURE DE LA VALEUR CANDIDATE ---
function getCandidateValue(data, key) {
    if (data.hasOwnProperty(key)) return data[key];
    return CONFIG[key];
}

// --- VALIDATION DE LA COHÉRENCE DE CONFIGURATION ---
function validateConfigConsistency(data) {
    let intervalMs = getCandidateValue(data, "CheckIntervalMs");
    let smoothingSeconds = getCandidateValue(data, "SmoothingSeconds");
    let logDelayMs = getCandidateValue(data, "LogDelayMs");

    // --- COHÉRENCE DES TEMPORISATIONS ---
    if (logDelayMs >= intervalMs) 
        return rejectConfig("LogDelayMs doit être inférieur à CheckIntervalMs");

    // --- COHÉRENCE DE L'ÉCHANTILLONNAGE ---
    let sampleCount = Math.ceil((smoothingSeconds * 1000) / intervalMs);
    if (sampleCount < 2)
        return rejectConfig("Échantillonnage insuffisant pour le calcul des pentes");

    // --- COHÉRENCE DE L'HYSTÉRÉSIS CRITIQUE ---
    if (getCandidateValue(data, "CriticalWaterHysteresis") >= getCandidateValue(data, "CriticalWaterTemp"))
        return rejectConfig("CriticalWaterHysteresis doit être inférieur à CriticalWaterTemp");

    return true;
}

// --- FONCTION LOG DOUBLE SORTIE (CONSOLE + MQTT) ---
function smartLog(msg, packetId) {
    if (CONFIG.Debug) print(msg); // Affichage console Shelly

    if (MQTT.isConnected()) {
        let logPayload = {
            id: typeof packetId === "number" ? packetId : currentPacketId,
            msg: msg
        };
        // Envoi vers HA (on ne met pas le retain pour les logs texte)
        MQTT.publish(CONFIG.MqttLogTopic, JSON.stringify(logPayload), 0, false);
    }
}

// --- ENREGISTREMENT DE L'ÉTAT OBSERVÉ DU RELAIS ---
function recordRelayRead(cycle, sequence, component, powerW, overdueReadSequence) {
    // Ignorer les lectures obsolètes
    if (cycle <= relayReadCycle) return false;

    // Mémorisation de l'observation précédente
    let previousOutput = relayObserved;
    let consecutive = cycle === relayReadCycle + 1;

    // Vérification de la comparabilité des observations
    let comparable = previousOutput !== null && cycle === relayReadCycle + 1 && sequence === relayReadSequence &&
    sequence === relayCommandSequence && !relayCommandPending && !relayCommandError;

    // Discontinuité des observations électriques
    if (cycle !== relayReadCycle + 1 || sequence !== relayReadSequence)
        resetPowerCandidate();
    
    relayReadCycle = cycle;
    relayReadSequence = sequence;

    // État électrique observé
    relayObserved = component && typeof component.output === "boolean" ? component.output : null;

    // Origine de la dernière commande connue
    relaySource = component && typeof component.source === "string" ? component.source : null;
    // Erreurs signalées par le composant physique
    relayErrors = component ? (component.errors || []) : null;
    // Qualification d'une lecture actuelle sans erreur matérielle
    deviceReadClear = getRelayReadStatus() === "CURRENT" && (typeof component.errors === "undefined" || JSON.stringify(component.errors) === "[]");
    // Détection d'une nouvelle occurrence matérielle
    if (relayErrors && relayErrors.length > 0) {
        let code = relayErrors[0];
        if (typeof code !== "string" || !code) code = "UNKNOWN";
        if (relayDeviceError !== code) latchDeviceFault(code);

        relayDeviceError = code;
    } else if (deviceReadClear) {
        relayDeviceError = null;
    }

    // Série d'observations électriques après dépassement du délai RPC
    let observation = relayCommandPending ? getOverdueRelayObservation(overdueReadSequence) : null;
    if (observation === "MATCH" || observation === "MISMATCH") {
        let nowMs = Shelly.getUptimeMs();
        let gapMs = nowMs - overdueLastReadMs;
        let continuous = consecutive && gapMs >= 0 && gapMs <= 2 * CONFIG.CheckIntervalMs;

        overdueLastReadMs = nowMs;
        overdueObservationCount = continuous && relayObserved === previousOutput ? overdueObservationCount + 1 : 1;
        if (overdueObservationCount === 1) overdueFirstReadMs = overdueLastReadMs;
    }
    else
        overdueObservationCount = 0;
    
    // Qualification de l'observation électrique
    let previousFault = powerFaultActive;
    updatePowerDiagnostic(powerW);

    // Journalisation des transitions électriques
    if (previousFault !== powerFaultActive || lastPowerDiagnostic !== powerDiagnostic) {
        lastPowerDiagnostic = powerDiagnostic;

        smartLog("POWER | cycle=" + cycle +
            " | diag=" + powerDiagnostic +
            " | active=" + powerFaultActive +
            " | latched=" + powerFaultLatched +
            " | rev=" + powerFaultRevision +
            " | storage=" + powerStorageValid);
    }

    // Mémorisation d'une observation conforme
    if (sequence === relayCommandSequence && !relayCommandError && relayObserved !== null && relayObserved === relayCommandTarget)
        relayMatchedSequence = sequence;
    // Sortie conforme observée après dépassement RPC, avant acquittement
    else if (observation === "MATCH")
        relayMatchedSequence = overdueReadSequence;

    // Transition électrique sans nouvelle commande identifiée
    return comparable && relayObserved !== null && relayObserved !== previousOutput;
}

// --- CLASSIFICATION DES TRANSITIONS ÉLECTRIQUES ---
function classifyRelayTransition(component) {
    // Défaut signalé par le composant Shelly
    if (component.errors && component.errors.length > 0) return "DEVICE_ERROR";
    // Initialisation du composant
    if (relaySource === "init") return "INIT";
    // Commande locale
    if (relaySource === "loopback") return "LOCAL";
    // Origine indisponible
    if (!relaySource) return "UNKNOWN";

    // Origine identifiée, intervention humaine non confirmée
    return "UNCONFIRMED";
}

// --- DIAGNOSTIC DE LA COMMANDE DU RELAIS ---
function getRelayDiagnostic() {
    // Transaction en cours
    if (relayCommandPending) return "PENDING";
    // Échec RPC
    if (relayCommandError) return "RPC_ERROR";
    // Lecture antérieure à la transaction courante
    if (relayReadSequence !== relayCommandSequence) return "WAIT_READ";
    // État électrique indisponible
    if (relayObserved === null) return "UNKNOWN";
    // Aucune commande depuis le démarrage
    if (relayCommandTarget === null) return "NO_COMMAND";
    // Observation conforme
    if (relayObserved === relayCommandTarget) return "MATCH";
    // Changement après une observation conforme
    if (relayMatchedSequence === relayCommandSequence) return "CHANGED";

    // Discordance initiale
    return "MISMATCH";
}

// --- DIAGNOSTIC ÉLECTRIQUE INSTANTANÉ ---
function getPowerDiagnostic(output, powerW) {
    if (typeof output !== "boolean") return "UNKNOWN";
    if (!isValidNumber(powerW)) return "UNKNOWN";
    if (powerW < 0) return "UNKNOWN";

    let detected = powerW > CONFIG.PowerDetectionThresholdW;

    if (output)
        return detected ? "POWER_DETECTED" : "NO_POWER";

    return detected ? "UNEXPECTED_POWER" : "OFF";
}

// --- RÉINITIALISATION DU CANDIDAT ÉLECTRIQUE ---
function resetPowerCandidate() {
    powerFaultCandidate = null;
    powerFaultSinceMs = null;
}

// --- QUALIFICATION TEMPORELLE DU DIAGNOSTIC ÉLECTRIQUE ---
function updatePowerDiagnostic(powerW) {
    powerDiagnostic = getPowerDiagnostic(relayObserved, powerW);

    // En attente RPC, seules les lectures qualifiées après dépassement sont exploitables
    let usable = relayCommandPending ? overdueObservationCount > 0 : relayReadSequence === relayCommandSequence;
    if (powerDiagnostic === "UNKNOWN" || !usable) {
        resetPowerCandidate();
        return;
    }

    // Une nouvelle série ne reprend pas la temporisation précédente
    if (relayCommandPending && overdueObservationCount === 1)
        resetPowerCandidate();

    // Identification d'une incohérence électrique
    let fault = powerDiagnostic === "NO_POWER" || powerDiagnostic === "UNEXPECTED_POWER";
    let target = fault ? powerDiagnostic : null;

    // État déjà confirmé
    if (target === powerFaultActive) {
        resetPowerCandidate();
        return;
    }

    // Qualification du défaut ou du rétablissement
    let candidate = fault ? target : "RECOVERY";
    let now = Shelly.getUptimeMs();

    if (powerFaultCandidate !== candidate || now < powerFaultSinceMs) {
        powerFaultCandidate = candidate;
        powerFaultSinceMs = now;
        return;
    }

    // Temporisation de confirmation
    if (now - powerFaultSinceMs < CONFIG.PowerFaultDelayMs) return;

    // Confirmation du nouvel état
    powerFaultActive = target;

    // Mémorisation uniquement à la confirmation d'un défaut
    if (target !== null)
        latchPowerFault(target);

    resetPowerCandidate();
}

// --- JOURNALISATION DES TRANSITIONS DU RELAIS ---
function logRelayObservation() {

    let diagnostic = getRelayDiagnostic();

    // Aucun changement observable
    if ((!relayLogPending || !MQTT.isConnected()) && diagnostic === lastRelayDiagnostic && relayObserved === lastLoggedOutput && relaySource === lastLoggedSource) return;

    smartLog("RELAY | diag=" + diagnostic + " | output=" + relayObserved + " | source=" + relaySource + " | readSeq=" + relayReadSequence + " | cmdSeq=" + relayCommandSequence);

    lastRelayDiagnostic = diagnostic;
    relayLogPending = !MQTT.isConnected();
    lastLoggedOutput = relayObserved;
    lastLoggedSource = relaySource;
}

// --- TRAITEMENT DU RETOUR RPC DU CIRCULATEUR ---
function onRelayCommandResult(result, errorCode, errorMessage, sequence) {
    // Ignorer les réponses obsolètes ou déjà traitées
    if (sequence !== relayCommandSequence ||
        !relayCommandPending) {
        return;
    }

    // Fin de la transaction RPC
    relayCommandPending = false;
    overdueObservationCount = 0;

    // Enregistrement du résultat
    relayCommandErrorCode = errorCode;
    relayCommandError = errorCode !== 0;

    // Journalisation des erreurs
    if (relayCommandError)
        smartLog("RPC Switch.Set #" + sequence + " erreur " + errorCode + " : " + errorMessage);
}

// --- ÉMISSION D'UNE COMMANDE RPC DU CIRCULATEUR ---
function sendRelayCommand(target) {
    // Une nouvelle commande invalide la stabilité observée
    retryRecoverySinceMs = null;

    // Identification de la transaction
    relayCommandSequence++;

    // Mémorisation de la commande
    relayCommandTarget = target;
    relayCommandTimestamp = Shelly.getUptimeMs();
    relayCommandPending = true;
    overdueObservationCount = 0;

    // Réinitialisation du résultat de la transaction précédente
    relayCommandError = false;
    relayCommandErrorCode = 0;

    // Émission RPC avec identification de la transaction
    Shelly.call("Switch.Set", { id: CONFIG.CirculatorRelayId, on: target }, onRelayCommandResult, relayCommandSequence);
}

// --- RESTAURATION DE LA TENTATIVE SIMULÉE ---
function initRetry() {
    try {
        let raw = Script.storage.getItem("retryUsed");

        if (raw !== null && raw !== "0" && raw !== "1") return false;

        emergencyRetryUsed = raw === "1";

        return true;
    } catch (e) {
        return false;
    }
}

// --- ÉCRITURE VÉRIFIÉE AVANT CHANGEMENT D'ÉTAT ---
function saveRetry(used) {
    let raw = used ? "1" : "0";

    try {
        Script.storage.setItem("retryUsed", raw);

        if (Script.storage.getItem("retryUsed") === raw) {
            emergencyRetryUsed = used;
            return true;
        }
    } catch (e) {
        // Même inhibition en cas d'exception ou de relecture incohérente.
    }

    retryStorageValid = false;
    smartLog("RETRY | STORAGE_ERROR | Ecriture non confirmee");

    return false;
}

// --- RESTAURATION DU DÉFAUT MATÉRIEL ---
function initDeviceFault() {
    try {
        let raw = Script.storage.getItem("deviceFault");
        if (raw === null) return true;

        let state = JSON.parse(raw);
        // Validation de la révision
        if (!state || !isPositiveInteger(state.rev) || state.rev > 2147483647) return false;
        // Validation du défaut mémorisé
        if (state.fault !== null && (typeof state.fault !== "string" || !state.fault)) return false;

        deviceFaultRevision = state.rev;
        deviceFaultLatched = state.fault;

        return true;
    } catch (e) {
        return false;
    }
}

// --- SAUVEGARDE DU DÉFAUT MATÉRIEL ---
function saveDeviceFault(fault) {
    try {
        let raw = JSON.stringify({
            rev: deviceFaultRevision,
            fault: fault
        });

        Script.storage.setItem("deviceFault", raw);
        // Vérification de l'écriture
        if (Script.storage.getItem("deviceFault") === raw) return true;

    } catch (e) {
        // Écriture non confirmée.
    }

    deviceStorageValid = false;
    smartLog("DEVICE | STORAGE_ERROR | Ecriture non confirmee");

    return false;
}

// --- MÉMORISATION D'UN DÉFAUT MATÉRIEL ---
function latchDeviceFault(fault) {
    deviceFaultLatched = fault;

    if (!deviceStorageValid) return;

    // Protection contre le dépassement du compteur
    if (deviceFaultRevision >= 2147483647) {
        deviceStorageValid = false;
        return;
    }

    deviceFaultRevision++;
    saveDeviceFault(fault);
}

// --- ACQUITTEMENT DU DÉFAUT MATÉRIEL ---
function ackDeviceFault(cmd) {
    // Validation structurelle
    if (!cmd || typeof cmd !== "object" || Object.keys(cmd).length !== 2) return false;
    // Validation de la session et de la révision
    if (manualSession === null || cmd.session !== manualSession || cmd.revision !== deviceFaultRevision) return false;
    // Vérification de la mémoire du défaut
    if (!deviceStorageValid || deviceFaultLatched === null) return false;
    // Vérification de la disparition effective du défaut
    if (getRelayReadStatus() !== "CURRENT" || !deviceReadClear || relayDeviceError !== null) return false;
    // Persistance de l'acquittement
    if (!saveDeviceFault(null)) return false;

    deviceFaultLatched = null;
    return true;
}

// --- RESTAURATION DU DÉFAUT ÉLECTRIQUE ---
function initPowerFault() {
    try {
        let raw = Script.storage.getItem("powerFault");
        if (raw === null) return true;

        let state = JSON.parse(raw);

        // Validation de la révision
        if (!state || !isPositiveInteger(state.rev) || state.rev > 2147483647) return false;
        // Validation du défaut mémorisé
        if (state.fault !== null && state.fault !== "NO_POWER" && state.fault !== "UNEXPECTED_POWER") return false;

        powerFaultRevision = state.rev;
        powerFaultLatched = state.fault;

        return true;
    } catch (e) {
        return false;
    }
}

// --- SAUVEGARDE DU DÉFAUT ÉLECTRIQUE ---
function savePowerFault(fault) {
    try {
        let raw = JSON.stringify({rev: powerFaultRevision, fault: fault});
        Script.storage.setItem("powerFault", raw);

        // Vérification de l'écriture
        return Script.storage.getItem("powerFault") === raw;
    } catch (e) {
        return false;
    }
}

// --- MÉMORISATION D'UN DÉFAUT CONFIRMÉ ---
function latchPowerFault(fault) {
    powerFaultLatched = fault;

    // Protection contre le dépassement du compteur
    if (powerFaultRevision >= 2147483647) {
        powerStorageValid = false;
        return;
    }

    powerFaultRevision++;

    if (powerStorageValid)
        powerStorageValid = savePowerFault(fault);
}

// --- ACQUITTEMENT DU DÉFAUT ÉLECTRIQUE ---
function ackPowerFault(cmd) {
    // Validation structurelle
    if (!cmd || typeof cmd !== "object" || Object.keys(cmd).length !== 2) return false;
    // Validation de la session et de la révision
    if (manualSession === null || cmd.session !== manualSession ||cmd.revision !== powerFaultRevision) return false;
    // Vérification de la cohérence du diagnostic
    if (!powerStorageValid || powerFaultLatched === null || powerFaultActive !== null || relayCommandPending || relayReadSequence !== relayCommandSequence) return false;
    // Seul un diagnostic électrique cohérent permet l'acquittement
    if (powerDiagnostic !== "OFF" && powerDiagnostic !== "POWER_DETECTED") return false;
    // Persistance de l'acquittement
    powerStorageValid = savePowerFault(null);

    if (!powerStorageValid) return false;

    powerFaultLatched = null;

    return true;
}

// --- INITIALISATION DE LA SESSION MANUELLE ---
function initManualSession() {
    try {
        if (typeof Script === "undefined" || !Script.storage)
            return null;

        let key = "manualSession";
        let raw = Script.storage.getItem(key);
        let num = raw === null ? 0 : JSON.parse(raw);

        // Vérification du compteur persistant
        if (raw !== null && !isPositiveInteger(num)) return null;
        // Protection contre le dépassement du compteur
        if (num >= 2147483647) return null;

        let next = JSON.stringify(num + 1);
        Script.storage.setItem(key, next);

        // Vérification de l'écriture
        return Script.storage.getItem(key) === next ? next : null;

    } catch (exception) {
        return null;
    }
}

// --- ÉTAT ET EXPIRATION DU CONTRÔLE MANUEL ---
function isManualOverrideActive() {
    if (manualOverrideUntilMs === 0) return false;

    if (Shelly.getUptimeMs() < manualOverrideUntilMs)
        return true;

    manualOverrideUntilMs = 0;
    manualOverrideRevision++;

    return false;
}

// --- RÉVOCATION DU CONTRÔLE MANUEL ---
function revokeManualOverride(reason) {
    if (manualOverrideUntilMs === 0) return;

    manualOverrideUntilMs = 0;
    manualOverrideRevision++;
    smartLog("MANUAL | Révocation : " + reason + " | Revision=" + manualOverrideRevision);
}

// --- GESTION DES DEMANDES DE CONTRÔLE MANUEL ---
function requestManualOverride(action, revision) {

    let active = isManualOverrideActive();

    // Rejet d'une commande obsolète ou déjà traitée
    if (revision !== manualOverrideRevision) return false;
    if (action === "RELEASE") {
        if (!active) return false;
        manualOverrideUntilMs = 0;

    } else {

        // START uniquement si inactif
        // RENEW uniquement si actif
        if (action !== (active ? "RENEW" : "START")) return false;

        let nextUntilMs = Shelly.getUptimeMs() + CONFIG.ManualOverrideMinutes * 60000;
        // Vérification de la validité et de la prolongation effective
        if (!isValidNumber(nextUntilMs) || nextUntilMs <= manualOverrideUntilMs) return false;
        manualOverrideUntilMs = nextUntilMs;
    }

    manualOverrideRevision++;
    if (action === "START") {
        resetStepAndCounter();
        syncExtinctionStep();
    }

    return true;
}

// --- VALIDATION DES COMMANDES DE CONTRÔLE MANUEL ---
function handleManualOverride(cmd) {

    // Validation structurelle
    if (!cmd || typeof cmd !== "object" || Object.keys(cmd).length !== 3) return false;
    // Validation de la session
    if (manualSession === null || cmd.session !== manualSession) return false;
    // Interdiction de prise de contrôle en urgence
    if (cmd.action !== "RELEASE" && hasActiveEmergency()) return false;

    return requestManualOverride(cmd.action, cmd.revision);
}

// --- ACTIVATION LOGIQUE DU MOTEUR DE RÉGULATION ---
function startRegulation() {
    if (isRunning) return;

    lastStartTime = Date.now() / 1000;
    isExtinguished = false;
    resetStepAndCounter();
    isRunning = true;
}

// --- FONCTION DE MISE A JOUR DU CONTACTEUR ---
// Retourne true si une transition logique est acceptée et une commande demandée.
// La confirmation physique reste asynchrone.
function updateRelay(status, reason) {
	// --- REFUS DES ARRÊTS EN CAS D'URGENCE ACTIVE ---
    if (status === false && hasActiveEmergency()) {
        smartLog("Arrêt refusé : Mode d'urgence actif");
        return false;
    }
	
    if (status === isRunning) return false;
    
    // --- REFUS DE MARCHE SUR DÉFAUT INTERNE DU SHELLY ---
    if (status && relayDeviceError !== null) {
        cycleReason = "Marche refusée : défaut Shelly " + relayDeviceError;
        smartLog(cycleReason);
        return false;
    }

    // Vérification de l'immunité temporelle avant de couper
    if (status === false) {
        let now = Date.now() / 1000;
        let elapsedMin = (now - lastStartTime) / 60;
        let minRunTime = isEmergency ? CONFIG.EmergencyRuntimeMinute : CONFIG.MinRunTimeMinutes;
        if (elapsedMin < minRunTime) {
            lastReason = "Refus de coupure : Raison : " + reason;
			cycleReason = lastReason;
            smartLog("Refus de coupure : Immunité démarrage en cours (" + elapsedMin.toFixed(1) + "min / " + minRunTime + "min)");
            smartLog(lastReason);
            return false;
        }

        // Désactivation logique de la régulation
        isRunning = false;
    } else 
        startRegulation();
    
    sendRelayCommand(status);
	smartLog("********** COMMANDE RPC #" + relayCommandSequence + " : CIRCULATEUR " + (status ? "ON" : "OFF") + " DEMANDÉ **********");
    smartLog("Raison : " + reason);
    lastReason = reason;
	cycleReason = reason;

    return true;
}

// --- RÉINITIALISATION DE LA PROGRESSION D'EXTINCTION ---
function resetExtinctionProgress() {
    extinctionStep = 0;
    extinctionTimerMs = 0;
    stabilityCounterMs = 0;
    currentStabMin = 0;
    baseDeltaForStability = 0;
}

// --- RÉINITIALISATION COMPLÈTE DE L'EXTINCTION ---
function resetStepAndCounter() {
    resetExtinctionProgress();
    lastExtinctionStep = INVALID_EXTINCTION_STEP;
}

// --- FONCTION DE MISE A JOUR DU COMPOSANT EXTINCTION STEP ---
function syncExtinctionStep() {
    if (lastExtinctionStep === extinctionStep) return;

    let stepComponent = Virtual.getHandle("number:" + CONFIG.StepComponentId);
    if (stepComponent) {
        stepComponent.setValue(extinctionStep);
        lastExtinctionStep = extinctionStep;
    }
}

// --- FONCTION DE TRAITEMENT DES PALIERS D'EXTINCTION ---
function processExtinctionStep(step, currentDelta) {
	// Sélection de la bonne durée selon l'étape
    let targetStepTime = 0;
	switch(step) {
		case 1:
			targetStepTime = CONFIG.ExtinctionStep1TimeMin;
			break;
		case 2:
			targetStepTime = CONFIG.ExtinctionStep2TimeMin;
			break;
		case 3:
			targetStepTime = CONFIG.ExtinctionStep3TimeMin;
			break;
		case 4:
			targetStepTime = CONFIG.ExtinctionStep4TimeMin;
			break;
		default:
			smartLog("==>>> Extinction step non géré ! <<<===");
			break;
	}
	
	if (currentDelta > (baseDeltaForStability + CONFIG.DeltaRecoveryThreshold)) {
		lastReason = "Reprise détectée pendant Palier " + step + " ! Retour en mode normal.";
		smartLog(lastReason);
		resetStepAndCounter();
	} else {
		extinctionTimerMs += CONFIG.CheckIntervalMs;
		stabilityCounterMs += CONFIG.CheckIntervalMs;
		currentStabMin = stabilityCounterMs / 60000;
					
		let stepMin = extinctionTimerMs / 60000;                    
		if (stepMin >= targetStepTime) {			
			if(step < 4) {
				extinctionStep++;
				extinctionTimerMs = 0;
				lastReason = ">>> PASSAGE EN EXTINCTION - ÉTAPE " + extinctionStep + " (Notification HA)";
				smartLog(lastReason);
			} else {
				// Proposition d'arrêt soumise à l'arbitrage central
                return true;
			}
		} else {
			lastReason = "Extinction Palier " + step + " en cours (" + stepMin.toFixed(1) + " / " + targetStepTime + " min)";
			smartLog(lastReason);
		}
	}

    // Aucune proposition d'arrêt pour ce cycle
    return false;
}

// --- QUALIFICATION DE LA LECTURE DU RELAIS ---
function getRelayReadStatus() {
    // Lecture absente, antérieure au cycle ou à la dernière commande
    if (relayReadCycle === 0 || relayReadCycle !== loopCounter || relayCommandPending || relayReadSequence !== relayCommandSequence) return "WAIT_READ";

    // Lecture reçue sans état exploitable du relais
    if (relayObserved === null) return "UNKNOWN";

    return "CURRENT";
}

// --- DURÉE DE LA TRANSACTION RPC EN COURS ---
function getRelayPendingMs() {
    return relayCommandPending ? Shelly.getUptimeMs() - relayCommandTimestamp : null;
}

// --- DÉPASSEMENT DU DÉLAI DE RÉPONSE RPC ---
function isRelayCommandOverdue(pendingMs) {
    if (typeof pendingMs === "undefined") pendingMs = getRelayPendingMs();
    return pendingMs !== null && pendingMs >= 30000;
}

// --- DIAGNOSTIC DES URGENCES MANUELLES ET THERMIQUES ---
function getEmergencyDiagnostic(active, pendingMs) {
    // Aucune demande d'urgence
    if (!active) return "INACTIVE";
    // Défaut matériel mémorisé et non levé
    if (relayDeviceError !== null) return "DEVICE_ERROR";
    // Échec de la dernière commande
    if (relayCommandError) return "COMMAND_ERROR";
    // Commande toujours en attente au-delà du délai
    if (isRelayCommandOverdue(pendingMs)) return "COMMAND_OVERDUE";
    // Observation indisponible
    if (relayObserved === null) return "UNKNOWN";
    // Attente d'une observation actualisée
    if (relayCommandPending || relayReadSequence !== relayCommandSequence) return "WAIT_READ";
    // Demande non satisfaite
    if (!relayObserved) return "RELAY_OFF";

    // Diagnostic de consommation électrique
    return powerDiagnostic;
}

// --- QUALIFICATION DE LA DEMANDE PRIORITAIRE DE CIRCULATION ---
function requiresPriorityCirculation() {
    return isManualEmergency || acquisitionFault || criticalOutletActive;
}

// --- QUALIFICATION GLOBALE DES URGENCES ---
function hasActiveEmergency() {
    return requiresPriorityCirculation() || isEmergency;
}

// --- QUALIFICATION DE LA SITUATION DE CIRCULATION PRIORITAIRE ---
function getPriorityRelayCase(pendingMs) {
    // Observation issue d'un cycle antérieur
    if (relayReadCycle !== loopCounter) return "WAIT_READ";

    // Réutilisation du diagnostic électrique existant
    let diag = getEmergencyDiagnostic(true, pendingMs);

    // Relais observé à l'arrêt
    if (diag === "RELAY_OFF") return isRunning ? "REGULATION_ON_RELAY_OFF" : "REGULATION_OFF_RELAY_OFF";
    // Relais observé en marche
    if (diag === "POWER_DETECTED" || diag === "NO_POWER") return isRunning ? "REGULATION_ON_RELAY_ON" : "REGULATION_OFF_RELAY_ON";

    // Observation indisponible ou défaut identifié
    return diag;
}

// --- CONSÉQUENCES COMMUNES À TOUTE URGENCE ---
function applyEmergencyEffects(reason) {
    // Interruption du réarmement de la tentative d'urgence
    retryRecoverySinceMs = null;
    revokeManualOverride(reason);

    // Invalidation de toute progression d'extinction
    if (extinctionStep > 0 || stabilityCounterMs > 0 || baseDeltaForStability !== 0)
        resetExtinctionProgress();

    syncExtinctionStep();
}

// --- ENTRÉE EN DÉFAUT D'ACQUISITION ---
function enterAcquisitionFault() {
    acquisitionFault = true;

    // Invalidation de la continuité instrumentale
    if (thermalSamples > 0) {
        waterOutHist = [];
        waterInHist = [];
        bodyHist = [];
        thermalSamples = 0;
        lastThermalCycle = -1;
    }

    applyEmergencyEffects("ACQUISITION_FAULT");
}

// --- OBSERVATION DE LA RÉCONCILIATION D'URGENCE ---
function observeEmergencyRetry(readCycle, powerW) {
    if (!retryStorageValid) return;

    // Réarmement de la simulation après retour stable hors urgence
    if (emergencyRetryUsed) {
        if (hasActiveEmergency() || getRelayReadStatus() !== "CURRENT" || relayCommandError || relayDeviceError !== null || !powerStorageValid ||
            powerFaultActive !== null || relayObserved !== isRunning || powerDiagnostic !== (isRunning ? "POWER_DETECTED" : "OFF")) {
            retryRecoverySinceMs = null;
            return;
        }

        let now = Shelly.getUptimeMs();
        let period = CONFIG.CheckIntervalMs;

        if (retryRecoverySinceMs === null || now < retryRecoverySinceMs || now - retryRecoverySinceMs > 2 * period)
            retryRecoverySinceMs = now;
        else if (now - retryRecoverySinceMs >= period) {
            saveRetry(false);
            retryRecoverySinceMs = null;
        }
        return;
    }

    // Erreur matérielle observée ou absence de demande active
    if (!deviceStorageValid || deviceFaultLatched !== null || !isRunning || (!isManualEmergency && !isEmergency)) return;
    // Observation courante et discordance confirmée
    if (readCycle !== loopCounter || getEmergencyDiagnostic(true) !== "RELAY_OFF") return;
    // Vérification de la dernière cible et de l'origine
    if (relayCommandTarget !== true || relaySource === "init" || !relaySource) return;
    // Vérification des observations et défauts électriques
    if (powerW !== 0 || !powerStorageValid || powerFaultActive !== null || powerFaultLatched !== null) return;

    // Mémorisation de la tentative simulée
    if (!saveRetry(true)) return;
    smartLog("SIMULATION | Urgence : tentative ON unique");
}

// --- OBSERVATION DU RELAIS APRÈS DÉPASSEMENT DU DÉLAI RPC ---
function getOverdueRelayObservation(overdueReadSequence) {
    if (relayDeviceError !== null) return "DEVICE_ERROR";
    if (relayReadCycle !== loopCounter || overdueReadSequence !== relayCommandSequence) return "WAIT_READ";
    if (relayObserved === null) return "UNKNOWN";
    return relayObserved === relayCommandTarget ? "MATCH" : "MISMATCH";
}

// --- CONSTRUCTION DU MONITORING ---
function buildMonitoring(status, powerW, criticalOutletRaw, overdueReadSequence) {
    let valid = relayObserved !== null;
    let pendingMs = getRelayPendingMs();
    let priority = requiresPriorityCirculation();
    let overdue = isRelayCommandOverdue(pendingMs);
    return {
        packet_id: currentPacketId,
        script_version: SCRIPT_VERSION,                             //*
        acquisition_status: status,                                 //*
        water_out: null,
        water_in: null,
        body_temp: null,
        body_slope: null,
        delta: null,
        delta_slope: null,
        water_out_slope: null,                                      //*
        water_in_slope: null,                                       //*
        water_common_slope: null,                                   //*
        water_out_raw: null,                                        //*
        critical_outlet_raw: criticalOutletRaw,                     //*
        critical_outlet_active: criticalOutletActive ? 1 : 0,       //*
        priority_circulation_requested: priority ? 1 : 0,        //*
        priority_relay_case: priority ? getPriorityRelayCase(pendingMs) : null, //*
        water_in_raw: null,                                         //*
        thermal_window_ready: 0,                                    //*
        acquisition_fault: acquisitionFault ? 1 : 0,                //*
        emergency_active: hasActiveEmergency() ? 1 : 0,             //*
        running: isRunning ? 1 : 0,
        manualEmergency: isManualEmergency ? 1 : 0,
        manual_emergency_diag: getEmergencyDiagnostic(isManualEmergency, pendingMs), //*
        thermal_emergency_diag: status === "OK" ? getEmergencyDiagnostic(isEmergency || criticalOutletActive, pendingMs) : null, //*
        emergency_temp: null,                                       //*
        emergency_delta: null,                                      //*
        delta_threshold_reached: null,                              //*
        water_temp_threshold_exceeded: null,                        //*
        restart_candidate: null,                                    //*
        delta_heat_candidate: null,                                 //*
        extinction_interrupted_at_step: null,                       //*
        relay: valid ? (relayObserved ? 1 : 0) : null,
        relay_source: relaySource,                                  //*
        relay_errors: relayErrors,                                  //*
        relay_device_error: relayDeviceError,                       //*
        relay_read_status: getRelayReadStatus(),                    //*
        relay_command_pending_ms: pendingMs,                         //*
        relay_command_overdue: overdue ? 1 : 0,                     //*
        relay_overdue_observation: overdue ? getOverdueRelayObservation(overdueReadSequence) : null, //*
        relay_overdue_count: overdue ? overdueObservationCount : null, //*
        relay_overdue_span_ms: overdue && overdueObservationCount > 0 ? overdueLastReadMs - overdueFirstReadMs : null, //*        
        retry_simulated: emergencyRetryUsed ? 1 : 0,                //*
        retry_storage_valid: retryStorageValid ? 1 : 0,
        retry_device_error_seen: deviceFaultLatched !== null ? 1 : 0,   //*
        device_fault_latched: deviceFaultLatched,                   //*
        device_fault_revision: deviceFaultRevision,                 //*
        device_storage_valid: deviceStorageValid ? 1 : 0,           //*
        relay_valid: valid ? 1 : 0,                                 //*
        relay_mismatch: valid ? (relayObserved !== isRunning ? 1 : 0) : null,   //*
        relay_power_w: powerW,                                      //*
        power_diag: powerDiagnostic,                                //*
        power_fault_active: powerFaultActive,                       //*
        power_fault_latched: powerFaultLatched,                     //*
        power_fault_revision: powerFaultRevision,                   //*
        power_storage_valid: powerStorageValid ? 1 : 0,             //*
        manual_session: manualSession,                              //* 
        manual_override_revision: manualOverrideRevision,           //*
        manual_override_remaining_s: Math.max(0, Math.ceil((manualOverrideUntilMs - Shelly.getUptimeMs()) / 1000)), //*
        stability: null,
        secondary_on: secondaryIsOn ? 1 : 0,
        secondary_valid: secondaryValid ? 1 : 0,                    //*
        secondary_fail_count: secondaryFailCount,                   //*
        extinction_step: extinctionStep,
        message: status === "OK" ? lastReason : status
    };
}

// --- PUBLICATION DU MONITORING ---
function publishMonitoring(payload) {
    if (!MQTT.isConnected()) return;

    MQTT.publish(CONFIG.MqttDataTopic, JSON.stringify(payload), 0, true);
}

// --- BOUCLE PRINCIPAL / LOGIQUE DE GESTION ---
function mainLoop() {
    // Vérification de l'expiration du contrôle manuel
    if (manualOverrideUntilMs !== 0)
        isManualOverrideActive();

	// Incrémentation du compteur de cycle
    loopCounter++;
	
    // 1. Récupération état secondaire
	if (!secondaryPending && loopCounter % CONFIG.SecondaryPollCycles === 0) {
		secondaryPending = true;
		Shelly.call("HTTP.GET", { url: "http://" + CONFIG.SecondaryShellyIP + "/rpc/Shelly.GetStatus" }, 
		function(secondaryRes, secondaryErr, secondaryErr_msg) {
			secondaryPending = false;
			let status = null;
			if (secondaryErr === 0 && secondaryRes && secondaryRes.code === 200) {
				status = parseJsonSafe(secondaryRes.body);
			}
			
			if (status && status["switch:0"] && typeof status["switch:0"].output === "boolean") {
				secondaryFailCount = 0;
				secondaryValid = true;
				secondaryIsOn = status["switch:0"].output;

			} else {
				secondaryValid = false;
				secondaryFailCount++;

				if (secondaryFailCount >= CONFIG.SecondaryFailLimit) {
					smartLog("Erreur Sync Secondaire: " + secondaryErr_msg);
					secondaryIsOn = false;
				}
			}
		});
	}

    // 2. Lecture des sondes et du relais
	let readCycle = loopCounter;
	let readSequence = relayCommandPending ? -1 : relayCommandSequence;
    let overdueReadSequence = isRelayCommandOverdue() ? relayCommandSequence : -1;
	Shelly.call("Shelly.GetStatus", {}, function(result, errorCode) {
        // Ignorer intégralement les lectures obsolètes
        if (readCycle <= relayReadCycle) return;

        // Verification de la validité du compteur de paquet
		if (packetCounter > CONFIG.PacketCounterMax) packetCounter = 0;
		currentPacketId = packetCounter++;

		// Vérification du résultat RPC
		if (errorCode !== 0 || !result) {
            enterAcquisitionFault();
            recordRelayRead(readCycle, readSequence, null, null, overdueReadSequence);
            publishMonitoring(buildMonitoring("RPC_ERROR", null, null, overdueReadSequence));
            smartLog("Erreur Shelly.GetStatus : " + errorCode);
            return;
        }

        let wOut = result["temperature:" + CONFIG.WaterOutputId] ? result["temperature:" + CONFIG.WaterOutputId].tC : null;
        let wIn = result["temperature:" + CONFIG.WaterInputId] ? result["temperature:" + CONFIG.WaterInputId].tC : null;
        let sBody = result["temperature:" + CONFIG.StoveBodyId] ? result["temperature:" + CONFIG.StoveBodyId].tC : null;	
        // Observation indépendante de la température critique brute
        let criticalOutletRaw = isValidNumber(wOut) ? (wOut >= CONFIG.CriticalWaterTemp ? 1 : 0) : null;
        // --- HYSTÉRÉSIS DE L'URGENCE CRITIQUE ---
        if (criticalOutletRaw !== null)
            criticalOutletActive = criticalOutletActive ? wOut >= CONFIG.CriticalWaterTemp - CONFIG.CriticalWaterHysteresis : criticalOutletRaw === 1;
		let relayComponent = result["switch:" + CONFIG.CirculatorRelayId];

        // --- PUISSANCE ACTIVE DU CIRCULATEUR ---
        let relayPowerW = relayComponent && isValidNumber(relayComponent.apower) ? relayComponent.apower : null;
		
		// Enregistrement de l'observation pour réconciliation
        let relayTransition = recordRelayRead(readCycle, readSequence, relayComponent, relayPowerW, overdueReadSequence);
        
        // Journalisation de l'observation du relais
        logRelayObservation();

        // Qualification des transitions électriques
        if (relayTransition)
            smartLog("RELAY | transition=" + classifyRelayTransition(relayComponent) + 
                " | output=" + relayObserved + 
                " | source=" + relaySource + 
                " | errors=" + JSON.stringify(relayComponent.errors || []) + 
                " | diag=" + getRelayDiagnostic());
        
		// Verification de la présence des sondes
        if (!isValidNumber(wOut) || !isValidNumber(wIn) || !isValidNumber(sBody)) {
            enterAcquisitionFault();
            let degraded = buildMonitoring("TEMP_INVALID", relayPowerW, criticalOutletRaw, overdueReadSequence);

            if (isValidNumber(wOut)) degraded.water_out_raw = wOut;
            if (isValidNumber(wIn)) degraded.water_in_raw = wIn;

            publishMonitoring(degraded);
            smartLog("Erreur : Sonde(s) thermique(s) invalide(s)");
            return;
        }

        // Qualification de la continuité des acquisitions thermiques
        let continuous = readCycle === lastThermalCycle + 1;

        // Détection d'une discontinuité hors initialisation
        if (lastThermalCycle >= 0 && !continuous)
            enterAcquisitionFault();

        thermalSamples = continuous ? Math.min(thermalSamples + 1, maxSamples) : 1;
        lastThermalCycle = readCycle;

        // Disponibilité d'une fenêtre thermique complète et continue
        let thermalWindowReady = thermalSamples === maxSamples;

        // Fin de récupération instrumentale
        if (thermalWindowReady)
            acquisitionFault = false;
		
		cycleReason = "";        
        // Mise à jour des historiques (Correction pour mJS Shelly)
        waterOutHist.push(wOut); if(waterOutHist.length > maxSamples) waterOutHist.splice(0, 1);
        waterInHist.push(wIn); if(waterInHist.length > maxSamples) waterInHist.splice(0, 1);
        bodyHist.push(sBody); if(bodyHist.length > maxSamples) bodyHist.splice(0, 1);
        
        // Calcul des moyennes de température
        let avgWOut = getAvg(waterOutHist);
        let avgWIn = getAvg(waterInHist);
        let avgBody = getAvg(bodyHist);
        let bodySlope = getSlope(bodyHist);
        let waterOutSlope = getSlope(waterOutHist);
        let waterInSlope = getSlope(waterInHist);
        let waterCommonSlope = thermalWindowReady ? (waterOutSlope + waterInSlope) / 2 : null;
        
        // Calcul des valeurs de delta
        let delta = avgWOut - avgWIn; 
        let deltaNow = waterOutHist[waterOutHist.length-1] - waterInHist[waterInHist.length-1];
        let deltaOld = waterOutHist[0] - waterInHist[0];
        let deltaSlope = thermalWindowReady ? (deltaNow - deltaOld) / smoothingMinutes : null;
        
        // Définition des différentes conditions       
        let isHeatingUp = thermalWindowReady && bodySlope >= CONFIG.HeatingSlopeThreshold;
        let veryFastHeating = thermalWindowReady && bodySlope >= (CONFIG.HeatingSlopeThreshold * CONFIG.VeryFastHeatingCoef);
        let stoveIsWarm = avgBody >= CONFIG.StartupBodyTemp;
        let hasThermalGain = avgBody > (avgWIn + CONFIG.MinBodyDiff);
        let hasMinimumGain = avgBody > (avgWIn + CONFIG.MinimumGainValue);

        // Définition des booléen
        let isCooling = thermalWindowReady && bodySlope < 0;
        let slopeAllowsDelta = thermalWindowReady && bodySlope >= CONFIG.MinSlopeThresholdForDelta;
		
		// Observations thermiques élémentaires
        let deltaThresholdReached = delta >= CONFIG.EmergencyDelta;
        let waterTempThresholdExceeded = avgWOut > CONFIG.EmergencyWaterTemp;
        // Qualification expérimentale du rallumage
        let restartCandidate = !isRunning && isExtinguished && isHeatingUp && hasThermalGain && delta >= CONFIG.MinWaterDeltaForStart;
        // Qualification expérimentale d'une chauffe avec delta élevé
        let deltaHeatCandidate = deltaThresholdReached && slopeAllowsDelta && isHeatingUp;
        // Mémorisation du palier interrompu pendant le cycle courant
        let extinctionInterruptedAtStep = null;
        // Qualification des urgences thermiques
        let emergencyByDelta = deltaThresholdReached && slopeAllowsDelta;
        let emergencyByTemperature = waterTempThresholdExceeded;

        isEmergency = emergencyByDelta || emergencyByTemperature;
        if (criticalOutletActive || isEmergency)
            applyEmergencyEffects("THERMAL_EMERGENCY");

        // Capture de la séquence avant les décisions du cycle
        let sequenceAtEntry = relayCommandSequence;
        // Observation de la réconciliation d'urgence
        observeEmergencyRetry(readCycle, relayPowerW);
        // --- AUTORISATIONS DE RÉGULATION AUTOMATIQUE ---
        let manualOverrideActive = isManualOverrideActive();

        let allowAutoStop = !hasActiveEmergency() && !manualOverrideActive;
        let allowAutoStart = !isManualEmergency && (!manualOverrideActive || isEmergency);
        // Autorisation des décisions d'extinction dépendantes des tendances thermiques
        let allowThermalStop = allowAutoStop && thermalWindowReady;
        
        // --- LOGIQUE DE DÉCISION ---

        // 0. SÉCURITÉ / URGENCE (PRIORITÉ ABSOLUE)
        if (!isRunning && requiresPriorityCirculation() && getPriorityRelayCase() === "REGULATION_OFF_RELAY_ON") {
            // Reprise logique sans nouvelle commande physique
            startRegulation();
            smartLog("Priorité : reprise logique, relais déjà ON");
        }
        else if (isManualEmergency)
            updateRelay(true, "!!! MODE URGENCE MANUEL ACTIF : MARCHE DEMANDÉE !!!");
        // Démarrage prioritaire sur température critique du départ brut
        else if (criticalOutletActive && !isRunning && getPriorityRelayCase() === "REGULATION_OFF_RELAY_OFF")
            updateRelay(true, "Départ critique : marche prioritaire demandée");
        // Départ critique avec lecture courante sans état du relais
        else if (criticalOutletActive && !isRunning && !relayCommandError && getRelayReadStatus() === "UNKNOWN")
            updateRelay(true, "Départ critique : marche demandée sans état du relais");

        // --- A. ALLUMAGE (ANTICIPATION BOOSTÉE + GESTION VERROU) ---
        let fastStart = veryFastHeating && hasMinimumGain;
        let normalStartEligible = isHeatingUp && stoveIsWarm && hasThermalGain && !isExtinguished;
        let startCondition = !isManualEmergency && (fastStart || (normalStartEligible && delta >= CONFIG.MinWaterDeltaForStart));
        // Si la pierre ne chauffe pas franchement, on monte le seuil pour éviter les rebonds
        // Seuil durci si pas de chauffe active
        let dynamicActivationThreshold = isHeatingUp ? CONFIG.StdActivationDelta : CONFIG.DynActivationDelta;
        // Demande dynamique évaluée avant les décisions d'arrêt
        let deltaStartAtEntry = delta >= dynamicActivationThreshold && (isEmergency || (!isExtinguished && !isCooling && slopeAllowsDelta && hasThermalGain));
        // Demande globale de circulation avant arbitrage
        let circulationRequested = isManualEmergency || startCondition || deltaStartAtEntry;

        if (!isManualEmergency && !startCondition && normalStartEligible)
            lastReason = "Attente Delta : Pierre chauffe mais eau stagnante (Delta " + delta.toFixed(1) + "° < " + CONFIG.MinWaterDeltaForStart + "°)";
        
        if (startCondition && !isRunning && allowAutoStart) {
            let reasonMsg = veryFastHeating ? "FORTE" : "détectée";
            updateRelay(true, "Anticipation : chauffe validée " + reasonMsg + " (Gain:" + (avgBody - avgWIn).toFixed(1) + "° | Pente:" + bodySlope.toFixed(2) + " | Delta Eau:" + delta.toFixed(1) + "°)");
        }
        
        // --- B. MOTEUR D'EXTINCTION AUTOMATIQUE (MULTI-PALIERS) ---
        if (isRunning && allowThermalStop) {
            // Capture de la progression avant évaluation thermique
            let observedStep = extinctionStep > 0 || stabilityCounterMs > 0 ? extinctionStep : null;	
            // 1. Détection d'une REPRISE DE FEU globale (Delta élevé ou Pente de corps positive)
            if (delta > CONFIG.StabilityMinDelta || isHeatingUp) {
                if (observedStep !== null) {
                    lastReason = "EXTINCTION INTERROMPUE (Étape " + extinctionStep + " | Delta: " + delta.toFixed(1) + "° | Pente: " + bodySlope.toFixed(2) + "°/min)";
                    smartLog(lastReason);
                    resetStepAndCounter();
                }
            }
            // 2. Phase d'observation initiale (Avant le déclenchement des paliers)
            else if (delta <= CONFIG.StabilityMinDelta && bodySlope <= CONFIG.StabilitySlopeThreshold && deltaSlope < CONFIG.StabilityDeltaThreshold && extinctionStep === 0) {
                if (stabilityCounterMs === 0) {
                    baseDeltaForStability = delta; // Capture du Delta au début de l'observation
                    lastReason = "Début observation stagnation : Delta ref = " + delta.toFixed(1) + "°";
                    smartLog(lastReason);
                }
                
                stabilityCounterMs += CONFIG.CheckIntervalMs;
                currentStabMin = stabilityCounterMs / 60000;
                
                // Vérification du seuil de reprise par le Delta (DeltaRecoveryThreshold)
                if (delta > (baseDeltaForStability + CONFIG.DeltaRecoveryThreshold)) {
                    lastReason = "Observation annulée : Reprise de chaleur (+ " + CONFIG.DeltaRecoveryThreshold + "°)";
                    smartLog(lastReason);
                    stabilityCounterMs = 0;
                    currentStabMin = 0;
                } else {
                    lastReason = "Analyse extinction : Stagnation Delta (" + deltaSlope.toFixed(2) + "°/min) depuis " + currentStabMin.toFixed(1) + " min";
                    smartLog(lastReason);
                }
                
                // Si la stagnation dure tout le temps max -> Passage au Palier 1
                if (currentStabMin >= CONFIG.MaxStabilityMinutes && stabilityCounterMs > 0) {
                    extinctionStep = 1;
                    extinctionTimerMs = 0;
                    lastReason = ">>> PASSAGE EN EXTINCTION - ÉTAPE 1 (Palier 1 - Notification HA)"; 
                    smartLog(lastReason);
                } 
            }
            // 3. Gestion des paliers 1 à 4
            else if (extinctionStep >= 1 && extinctionStep <= 4) {
                let extinctionRequested = processExtinctionStep(extinctionStep, delta);

                // Arbitrage de la proposition d'arrêt
                if (extinctionRequested && relayCommandSequence === sequenceAtEntry) {
                    if (updateRelay(false, "Extinction définitive : Fin du palier 4 sans reprise")) {
                        isExtinguished = true;
                        resetStepAndCounter();
                    }
                }
            }
			else {
                // Si on sort de toutes les conditions de surveillance
                if (stabilityCounterMs > 0) {
                    lastReason = "Observation interrompue : Dynamique redevenue positive";
                    smartLog(lastReason);
                }
                stabilityCounterMs = 0;
                currentStabMin = 0;
            }

            // Détection centralisée d'une interruption d'extinction
            if (isRunning && observedStep !== null && extinctionStep === 0 && stabilityCounterMs === 0)
                extinctionInterruptedAtStep = observedStep;
        }
        
        // --- C. DÉMARRAGE PAR DELTA DYNAMIQUE ET GESTION DU VERROU ---
        if (relayCommandSequence === sequenceAtEntry && !isRunning && !startCondition && allowAutoStart) {
            if (!thermalWindowReady && !deltaStartAtEntry)
                lastReason = "Pentes indisponibles | Fenêtre " + thermalSamples + "/" + maxSamples;
            else if (delta >= dynamicActivationThreshold) {
                let deltaStartRequested = isEmergency || (!isExtinguished && !isCooling && slopeAllowsDelta && hasThermalGain);
                if (!deltaStartRequested) {
                    let lockMsg = "Verrou d'extinction actif, "
                    if(isExtinguished)        lockMsg += "Poele éteint";
                    else if(!hasThermalGain)  lockMsg += "Pas de gain thermique réel (Pierre:" + avgBody.toFixed(1) + "°)";
                    else if(isCooling)        lockMsg += "Pierre en refroidissement";
                    else                      lockMsg += "Eau stagnante (Pente " + bodySlope.toFixed(2) + ")";
                    
                    lastReason = "Maintien OFF : " + lockMsg + " | Delta " + delta.toFixed(1) + "° ignoré";
                    smartLog(lastReason); 
                } else {
					let reason = isEmergency ? "SÉCURITÉ URGENCE" : "Standard";
					if (emergencyByTemperature)
						reason += " | Température départ (" + avgWOut.toFixed(1) + "° > " + CONFIG.EmergencyWaterTemp + "°)";

					if (emergencyByDelta)
						reason += " | Delta urgence (" + delta.toFixed(1) + "° >= " + CONFIG.EmergencyDelta + "°)";

					reason += " | Delta dynamique (" + delta.toFixed(1) + "° >= " + dynamicActivationThreshold + "°)";
					updateRelay(true, reason);
                }
            } else {
                // --- CONSTRUCTION DU MESSAGE "VÉRITÉ" ---
                let message = "Repos : Corps (" + avgBody.toFixed(1) + "°)";
                message += ", Delta faible (" + delta.toFixed(1) + "° < " + dynamicActivationThreshold + "°)";

                if (bodySlope >= CONFIG.HeatingSlopeThreshold) {
                    // Cas où ça chauffe mais qu'on attend le gain (ton bug de 18:06)
                    message += " | Pierre monte (" + bodySlope.toFixed(2) + "°/min) : En attente de gain (" + (avgBody - avgWIn).toFixed(1) + "°)";
                } else {
                    // Cas de repos total
                    message += " | Pas de pente active (" + bodySlope.toFixed(2) + "°/min)";
                }
                lastReason = message;
            }
        }
        // --- D. DIAGNOSTIC DE LA RÉGULATION ACTIVE ---
        else if (relayCommandSequence === sequenceAtEntry && isRunning && allowThermalStop && extinctionStep === 0 && stabilityCounterMs === 0 && extinctionInterruptedAtStep === null && cycleReason === "")
            lastReason = "Régulation active | Delta " + delta.toFixed(1) + "°";
        
		// Pilotage du stepComponent en fonction des décisions précédentes
		syncExtinctionStep();
        
		// --- ENVOI DES DONNÉES MQTT ---

        // --- DIAGNOSTIC DES DÉMARRAGES NON EXÉCUTÉS ---
        if (cycleReason === "" && !isRunning && !isManualEmergency) {
            if (isEmergency)
                cycleReason = "Urgence thermique détectée | Régulation inactive | Départ " + avgWOut.toFixed(1) + " °C | Delta " + delta.toFixed(1) + " °C";
            else if (manualOverrideActive && circulationRequested)
                cycleReason = "Contrôle manuel actif | Démarrage automatique suspendu";
        }

        // --- DIAGNOSTIC DE L'URGENCE CRITIQUE ---
        if (criticalOutletActive) {
            cycleReason = criticalOutletRaw === 1 ? "Départ critique : " : "Maintien urgence critique : ";
            cycleReason += wOut.toFixed(1) + "°C | Seuil : " + CONFIG.CriticalWaterTemp + "°C | Libération < " + (CONFIG.CriticalWaterTemp - CONFIG.CriticalWaterHysteresis) + "°C | Lissé : " + avgWOut.toFixed(1) + "°C";
        }
        // --- DIAGNOSTIC DES URGENCES PERSISTANTES ---
        else if (cycleReason === "") {
            if (isManualEmergency) cycleReason = "Urgence manuelle active";
            else if (acquisitionFault) cycleReason = "Acquisition en récupération";
            else if (isEmergency) cycleReason = "Urgence thermique active | Départ lissé " + avgWOut.toFixed(1) + " °C | Delta " + delta.toFixed(1) + " °C";
        }
        
        // initialisation du message si aucune raison n'a été définie
		if (cycleReason !== "") lastReason = cycleReason;

		// --- CONSTRUCTION DU MONITORING NOMINAL ---
        let payload = buildMonitoring("OK", relayPowerW, criticalOutletRaw, overdueReadSequence);

        payload.thermal_window_ready = thermalWindowReady ? 1 : 0;
        
        // Enrichissement des données thermiques
        payload.water_out = avgWOut;
        payload.water_in = avgWIn;
        payload.body_temp = avgBody;
        payload.body_slope = bodySlope;
        payload.delta = delta;
        payload.delta_slope = deltaSlope;
        payload.water_out_slope = waterOutSlope;
        payload.water_in_slope = waterInSlope;
        payload.water_common_slope = waterCommonSlope;
        payload.water_out_raw = wOut;
        payload.water_in_raw = wIn;

        // Enrichissement des états thermiques
        payload.emergency_temp = emergencyByTemperature ? 1 : 0;
        payload.emergency_delta = emergencyByDelta ? 1 : 0;
        payload.delta_threshold_reached = deltaThresholdReached ? 1 : 0;
        payload.water_temp_threshold_exceeded = waterTempThresholdExceeded ? 1 : 0;
        payload.restart_candidate = thermalWindowReady ? (restartCandidate ? 1 : 0) : null;
        payload.delta_heat_candidate = thermalWindowReady ? (deltaHeatCandidate ? 1 : 0) : null;
        payload.extinction_interrupted_at_step = extinctionInterruptedAtStep;
        payload.stability = currentStabMin;

        // Publication MQTT
        publishMonitoring(payload);
		
		// Monitoring (Toutes les 10s) complet debug sinon condensé
        if (CONFIG.Debug) {
            smartLog("--- Monitor primaire ---");
            smartLog("Eau : Out=" + avgWOut.toFixed(1) + "° In=" + avgWIn.toFixed(1) + "° | Delta=" + delta.toFixed(1) + "°");
            if (thermalWindowReady)
                smartLog("Corps : " + avgBody.toFixed(1) + "° | Pente : " + bodySlope.toFixed(2) + "°/min (Chauffe : " + (isHeatingUp ? "OUI" : "NON") + ")");
            else
                smartLog("Corps : " + avgBody.toFixed(1) + "° | Pente indisponible");
            smartLog("Secondaire : " + (secondaryIsOn ? "ON" : "OFF") + " | État système: " + (isRunning ? "RUNNING" : "STOPPED") + " | Contacteur : " + (relayObserved === null ? "UNKNOWN" : (relayObserved ? "ON" : "OFF")));
            smartLog("Message: " + lastReason);
            smartLog("Compteur de packet : " + currentPacketId);
        } else {
			let logPacketId = currentPacketId;
			let condensedLog = "pkt:" + logPacketId + " Out:" + avgWOut.toFixed(1) + "° In:" + avgWIn.toFixed(1) + "° | Corps:" + avgBody.toFixed(1) + "° | Δ:" + delta.toFixed(1) + "° | Msg:" + lastReason;
			// Un petit délai de sécurité (ex: 150ms) pour laisser la pile MQTT digérer le premier paquet
			Timer.set(CONFIG.LogDelayMs, false, function() {
				smartLog(condensedLog, logPacketId);
			});
		}
    });
}

// --- INITIALISATION DE LA SESSION DE CONTRÔLE MANUEL ---
let manualSession = initManualSession();

// --- RESTAURATION DE LA TENTATIVE SIMULÉE ---
retryStorageValid = initRetry();
if (!retryStorageValid)
    smartLog("RETRY | STORAGE_ERROR | Restauration impossible");

// --- RESTAURATION DU DÉFAUT ÉLECTRIQUE ---
powerStorageValid = initPowerFault();
if (!powerStorageValid)
    smartLog("POWER | STORAGE_ERROR | Restauration impossible");
else if (powerFaultLatched !== null)
    smartLog("POWER | RESTORED | fault=" + powerFaultLatched + " | rev=" + powerFaultRevision);

// --- RESTAURATION DU DÉFAUT MATÉRIEL ---
deviceStorageValid = initDeviceFault();
if (!deviceStorageValid)
    smartLog("DEVICE | STORAGE_ERROR | Restauration impossible");

// --- LOGIQUE DE COMMANDE MQTT (CONTROLE IS_RUNNING) ---
MQTT.subscribe(CONFIG.MqttControlTopic, function(topic, payload) {
    let data = parseJsonSafe(payload);
	if (data === null) {
		smartLog("MQTT : Message JSON invalide");
		return;
	}
	
	// --- VALIDATION STRUCTURELLE DE LA COMMANDE ---
    let keys = Object.keys(data);
    if (keys.length !== 1) {
        smartLog("MQTT : Une seule commande attendue");
        return;
    }

    let key = keys[0];

    // --- ACQUITTEMENT DU DÉFAUT MATÉRIEL ---
    if (key === "ackDeviceFault") {
        smartLog("MQTT | ackDeviceFault | " +
            (ackDeviceFault(data[key]) ? "OK" : "REFUS") +
            " | rev=" + deviceFaultRevision);

        return;
    }

    // --- ACQUITTEMENT DU DÉFAUT ÉLECTRIQUE ---
    if (key === "ackPowerFault") {
        if (ackPowerFault(data[key]))
            smartLog("MQTT : Défaut électrique acquitté | Revision=" + powerFaultRevision);
        else
            smartLog("MQTT : Acquittement du défaut électrique refusé");

        return;
    }

    // --- COMMANDE DE CONTRÔLE MANUEL TEMPORISÉ ---
    if (key === "manualOverride") {

        if (!handleManualOverride(data[key]))
            smartLog("MQTT : Contrôle manuel refusé");
        else
            smartLog("MQTT : Contrôle manuel accepté - " + data[key].action + " | Session=" + manualSession + " | Revision=" + manualOverrideRevision);

        return;
    }

    if (key !== "isEmergency" && key !== "isRunning") {
        smartLog("MQTT : Commande inconnue");
        return;
    }

    // --- VALIDATION DU TYPE ---
    if (typeof data[key] !== "boolean") {
        smartLog("MQTT : Booléen attendu pour " + key);
        return;
    }

    // --- GESTION DU MODE URGENCE MANUEL ---
    if (key === "isEmergency") {

        // Aucun changement d'état demandé
        if (data.isEmergency === isManualEmergency) return;

        isManualEmergency = data.isEmergency;
        if (isManualEmergency)
            applyEmergencyEffects("MANUAL_EMERGENCY");

        // Demande immédiate de circulation
        if (isManualEmergency && !isRunning)
            updateRelay(true, "Urgence manuelle : marche demandée");

        smartLog("MQTT : Mode Urgence -> " + (isManualEmergency ? "ACTIF" : "OFF"));
        return;
    }
    
    // --- GESTION DE LA COMMANDE DE CIRCULATION ---
    if (key === "isRunning") {
        let runningTarget = data.isRunning;

        // Priorité absolue des urgences actives
        if (!runningTarget && hasActiveEmergency()) {
            smartLog("MQTT : Arrêt refusé, Mode d'urgence actif");
            return;
        }
    
        if (runningTarget === isRunning) {
            smartLog("Commande MQTT ignorée : Le système est déjà sur " + (runningTarget ? "ON" : "OFF"));
            return;
        }

        if (runningTarget === true) {
            // --- CAS : FORÇAGE ALLUMAGE OU REPRISE DE CONTRÔLE ---
            smartLog("MQTT : Commande de REPRISE DE CONTRÔLE reçue.");
        
            // Activation du moteur et demande de circulation
            updateRelay(true, "Commande forcée MQTT : Reprise de contrôle");
        } 
        else {
            // --- CAS : FORÇAGE ARRÊT (SÉCURITÉ OU MAINTENANCE) ---
            smartLog("MQTT : Commande d'ARRÊT FORCÉ reçue.");
        
            // On active le verrou d'extinction. 
            // Sans ça, si le poêle est chaud, la logique auto le relancerait 10s plus tard !
            isExtinguished = true; 
        
            // On bypass l'immunité temporelle de updateRelay pour l'arrêt manuel
            // en forçant directement l'extinction ici.
            isRunning = false;
            stabilityCounterMs = 0;
            currentStabMin = 0;
        
            sendRelayCommand(false);
			smartLog("********** COMMANDE RPC #" + relayCommandSequence + " : ARRÊT MANUEL MQTT DEMANDÉ **********");
            lastReason = "Arrêt manuel via MQTT (Verrou activé)";
        }
    }
});
// --- LOGIQUE DE CONFIGURATION DYNAMIQUE MQTT ---
MQTT.subscribe(CONFIG.MqttSetConfigTopic, function(topic, payload) {
    // Verrouillage global de la configuration en cas d'urgence
    if (hasActiveEmergency())
        return rejectConfig("Modification interdite : urgence active");

	let data = parseJsonSafe(payload);
    if (data === null) 
        return rejectConfig("Objet JSON attendu");

    let keys = Object.keys(data);
    if (keys.length === 0)
        return rejectConfig("Configuration vide");
	
	// --- VALIDATION INDIVIDUELLE ---
    for (let i = 0; i < keys.length; i++) {
        let key = keys[i];
        if (!validateConfigAccess(key)) return;

        let value = normalizeConfigValue(key, data[key]);
        if (value === null) {
            return rejectConfig("Type invalide : " + key);
        }

        if (!validateConfigRange(key, value)) return;

        data[key] = value;
    }
	
	// --- VALIDATION DE LA COHÉRENCE GLOBALE ---
	if (!validateConfigConsistency(data)) return;
	
	// --- APPLICATION DE LA CONFIGURATION VALIDÉE ---
    for (let j = 0; j < keys.length; j++) {
        let key = keys[j];
        if ((key === "PowerDetectionThresholdW" || key === "PowerFaultDelayMs") && CONFIG[key] !== data[key]) {
            resetPowerCandidate();
            powerDiagnostic = "UNKNOWN";
        }

        CONFIG[key] = data[key];
    }
	
	// --- CONFIRMATION DE LA CONFIGURATION ---
    scheduleConfigPublish();

    // --- JOURNALISATION DES MODIFICATIONS ---
    for (let k = 0; k < keys.length; k++) {
        smartLog("MAJ CONFIG : " + keys[k] + " = " + data[keys[k]]);
    }
	
});

// Initialisation / Lancement de la régulation
mainLoop();
scheduleConfigPublish();
Timer.set(CONFIG.CheckIntervalMs, true, mainLoop);
print("Script Primaire V" + SCRIPT_VERSION + " opérationnel (Mode Debug : " + (CONFIG.Debug ? "ON" : "OFF") + ")");