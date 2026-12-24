'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createBench } = require('./primary.cjs');
const fault = { errors: ['overtemp'] };
const lost = { rpcError: -1 };
const start = { isRunning: true };
const emergency = { isEmergency: true };
const targets = b => b.commands.map(c => c.on);

function runningRequest() {
    const b = createBench();
    b.step();
    b.send(start);
    assert.deepEqual(targets(b), [true]);
    return b;
}

test('Lecture initiale, cycle suivant, erreur RPC et récupération', () => {
    const b = createBench();
    assert.equal(b.inspect('getRelayReadStatus()'), 'WAIT_READ');
    assert.equal(b.step().relay_read_status, 'CURRENT');
    b.begin();
    assert.equal(b.inspect('getRelayReadStatus()'), 'WAIT_READ');
    assert.equal(b.respond(lost).relay_read_status, 'UNKNOWN');
    assert.equal(b.step().relay_read_status, 'CURRENT');
});

test('Une observation actuelle peut signaler un défaut', () => {
    const b = createBench();
    const p = b.step(fault);
    assert.equal(p.relay_read_status, 'CURRENT');
    assert.equal(b.inspect('getEmergencyDiagnostic(true)'), 'DEVICE_ERROR');
});

test('Une réponse plus ancienne que la dernière lecture acceptée est ignorée', () => {
    const b = createBench();
    b.begin();
    assert.equal(b.respond(fault, 1).relay_device_error, 'overtemp');
    assert.equal(b.respond(), undefined);
    assert.equal(b.inspect('relayDeviceError'), 'overtemp');
});

test('Une lecture lancée pendant la commande reste invalide après acquittement', () => {
    const b = runningRequest();
    assert.equal(b.inspect('getRelayReadStatus()'), 'WAIT_READ');
    b.begin();
    b.commands[0].reply();
    assert.equal(b.inspect('getRelayReadStatus()'), 'WAIT_READ');
    assert.equal(b.respond({ on: true }).relay_read_status, 'WAIT_READ');
    assert.equal(b.step({ on: true }).relay_read_status, 'CURRENT');
    assert.equal(b.inspect('getRelayDiagnostic()'), 'MATCH');
});

for (const [label, sample, expected] of [
    ['échec RPC', lost, 'overtemp'],
    ['composant absent', { relay: null }, 'overtemp'],
    ['composant incomplet', { relay: {} }, 'overtemp'],
    ['errors nul', { errors: null }, 'overtemp'],
    ['défaut reconfirmé', fault, 'overtemp'],
    ['champ errors absent sur lecture valide', {}, null],
    ['tableau vide sur lecture valide', { errors: [] }, null]
]) {
    test('Mémoire du défaut / ' + label, () => {
        const b = createBench();
        b.step(fault);
        assert.equal(b.step(sample).relay_device_error, expected);
    });
}

const gaps = {
    'défaut actif': () => {},
    'perte RPC': b => b.step(lost),
    'lecture ancienne': b => { b.begin(); b.begin(); b.respond(); },
    'errors nul': b => b.step({ errors: null }),
    'composant absent': b => b.step({ relay: null })
};
for (const request of [start, emergency]) {
    for (const [label, gap] of Object.entries(gaps)) {
        test(Object.keys(request)[0] + ' / refus après ' + label, () => {
            const b = createBench();
            b.step(fault);
            gap(b);
            b.send(request);
            assert.deepEqual(targets(b), []);
            assert.equal(b.inspect('isRunning'), false);
            assert.equal(b.inspect('getEmergencyDiagnostic(true)'), 'DEVICE_ERROR');
        });
    }
}

test('Départ critique avec défaut connu, aucune marche automatique', () => {
    const b = createBench();
    b.step({ ...fault, out: 96, inlet: 81 });
    assert.deepEqual(targets(b), []);
});

test('Relais ON à 42 W, défaut non levé, aucune reprise logique', () => {
    const b = createBench();
    b.step(fault);
    b.send(emergency);
    const p = b.step({ on: true, errors: null });
    assert.equal(p.manual_emergency_diag, 'DEVICE_ERROR');
    assert.equal(p.running, 0);
    assert.deepEqual(targets(b), []);
});

for (const on of [false, true]) {
    test('Retour valide après défaut et perte RPC, relais ' + (on ? 'ON' : 'OFF'), () => {
        const b = createBench();
        b.step(fault);
        b.step(lost);
        b.send(emergency);
        assert.deepEqual(targets(b), []);
        const p = b.step({ on });
        assert.equal(p.running, 1);
        assert.deepEqual(targets(b), on ? [] : [true]);
    });
}

test('Une nouvelle commande ne reprend ni le code erreur ni le résultat précédent', () => {
    const b = runningRequest();
    b.commands[0].reply(-7);
    assert.equal(b.inspect('getRelayDiagnostic()'), 'RPC_ERROR');
    b.send({ isRunning: false });
    assert.deepEqual(targets(b), [true, false]);
    assert.equal(b.inspect('relayCommandErrorCode'), 0);
    assert.equal(b.inspect('getEmergencyDiagnostic(true)'), 'WAIT_READ');
    b.commands[0].reply();
    assert.equal(b.inspect('getRelayDiagnostic()'), 'PENDING');
    b.commands[1].reply();
    b.commands[1].reply(-8);
    assert.equal(b.inspect('getRelayDiagnostic()'), 'WAIT_READ');
    b.step();
    assert.equal(b.inspect('getRelayDiagnostic()'), 'MATCH');
});

test('Défaut conservé pendant une commande puis une lecture engagée avant son retour', () => {
    const b = runningRequest();
    b.step(fault);
    assert.equal(b.step().relay_device_error, 'overtemp');
    b.begin();
    b.commands[0].reply();
    assert.equal(b.respond().relay_device_error, 'overtemp');
    assert.equal(b.step({ on: true }).relay_device_error, null);
});

function checkAge(p, ms, overdue) {
    assert.equal(p.relay_command_pending_ms, ms);
    assert.equal(p.relay_command_overdue, overdue);
}

test('Sans commande, aucune durée publiée et aucun dépassement', () => {
    checkAge(createBench().step(), null, 0);
});

for (const ms of [0, 10000, 29999, 30000, 30001, 60000]) {
    test('Durée RPC publiée à ' + ms + ' ms, sans réémission', () => {
        const b = runningRequest();
        b.shiftWallClock(-3600000);
        checkAge(b.step({}, ms), ms, ms >= 30000 ? 1 : 0);
        assert.equal(b.inspect('getRelayDiagnostic()'), 'PENDING');
        assert.deepEqual(targets(b), [true]);
    });
}

for (const code of [0, -9]) {
    test('Acquittement tardif, code ' + code, () => {
        const b = runningRequest();
        for (let i = 1; i <= 6; i++) {
            checkAge(b.step(), i * 10000, i >= 3 ? 1 : 0);
        }
        assert.deepEqual(targets(b), [true]);
        b.commands[0].reply(code);
        checkAge(b.step({ on: true }), null, 0);
        assert.equal(b.inspect('getRelayDiagnostic()'), code ? 'RPC_ERROR' : 'MATCH');
        assert.equal(b.inspect('relayCommandErrorCode'), code);
    });
}

test('Nouvelle transaction, remise à zéro même après un retour obsolète', () => {
    const b = runningRequest();
    checkAge(b.step({}, 31000), 31000, 1);
    b.send({ isRunning: false });
    b.commands[0].reply(-7);
    checkAge(b.step({}, 123), 123, 0);
    assert.deepEqual(targets(b), [true, false]);
});

test('Perte de lecture en urgence, arrêt MQTT refusé et transaction initiale conservée', () => {
    const b = runningRequest();
    const p = b.step(lost, 31000);
    assert.equal(p.acquisition_fault, 1);
    checkAge(p, 31000, 1);
    b.send({ isRunning: false });
    assert.deepEqual(targets(b), [true]);
    checkAge(b.step(lost, 123), 31123, 1);
});

test('Une commande intercalée entre demande et réponse invalide la séquence de lecture', () => {
    const b = createBench();
    b.step(fault);
    b.begin();
    // Injection ciblée du transport pour isoler le contrôle de séquence.
    b.inspect('sendRelayCommand(false)');
    b.commands[0].reply();
    const p = b.respond();
    assert.equal(p.relay_read_status, 'WAIT_READ');
    assert.equal(p.relay_device_error, 'overtemp');
});

test('Urgence après échec de la commande OFF, aucun ancien résultat réutilisé', () => {
    const b = runningRequest();
    b.commands[0].reply();
    b.step({ on: true });
    b.send({ isRunning: false });
    b.commands[1].reply(-9);
    b.send(emergency);
    assert.deepEqual(targets(b), [true, false, true]);
    assert.equal(b.inspect('getEmergencyDiagnostic(true)'), 'WAIT_READ');
    assert.equal(b.inspect('relayCommandErrorCode'), 0);
});

// B5.3.5.3.10.5.4.6.14 — Dépassement du délai RPC en situation d'urgence.
function pendingEmergency() {
    const b = createBench();
    b.step();
    b.send(emergency);
    assert.deepEqual(targets(b), [true]);
    return b;
}

for (const on of [false, true]) {
    for (const ms of [29999, 30000, 60000]) {
        test('Urgence à ' + ms + ' ms, relais observé ' + (on ? 'ON' : 'OFF'), () => {
            const b = pendingEmergency();
            const p = b.step({ on }, ms);
            const expected = ms < 30000 ? 'WAIT_READ' : 'COMMAND_OVERDUE';
            checkAge(p, ms, ms < 30000 ? 0 : 1);
            assert.equal(p.relay, on ? 1 : 0);
            assert.equal(p.manual_emergency_diag, expected);
            assert.equal(p.priority_relay_case, expected);
            assert.equal(p.relay_read_status, 'WAIT_READ');
            assert.equal(b.inspect('getEmergencyDiagnostic(true)'), expected);
            assert.deepEqual(targets(b), [true]);
        });
    }
}

test('Le défaut matériel reste prioritaire sur le dépassement RPC', () => {
    const p = pendingEmergency().step(fault, 30000);
    checkAge(p, 30000, 1);
    assert.equal(p.manual_emergency_diag, 'DEVICE_ERROR');
    assert.equal(p.priority_relay_case, 'DEVICE_ERROR');
});

test('Le dépassement et la perte de lecture restent visibles simultanément', () => {
    const p = pendingEmergency().step(lost, 30000);
    assert.equal(p.manual_emergency_diag, 'COMMAND_OVERDUE');
    assert.equal(p.acquisition_status, 'RPC_ERROR');
    assert.equal(p.relay_read_status, 'WAIT_READ');
    assert.equal(p.relay, null);
});

for (const code of [0, -9]) {
    test('Urgence après réponse tardive, code ' + code, () => {
        const b = pendingEmergency();
        assert.equal(b.step({}, 31000).manual_emergency_diag, 'COMMAND_OVERDUE');
        b.commands[0].reply(code);
        const p = b.step({ on: true });
        checkAge(p, null, 0);
        assert.equal(p.manual_emergency_diag, code ? 'COMMAND_ERROR' : 'POWER_DETECTED');
        assert.deepEqual(targets(b), [true]);
    });
}

test('Urgence thermique seule, dépassement de la commande de marche', () => {
    const b = createBench();
    const hot = { out: 96, inlet: 81 };
    b.step(hot);
    const p = b.step(hot, 30000);
    assert.equal(p.thermal_emergency_diag, 'COMMAND_OVERDUE');
    assert.equal(p.manual_emergency_diag, 'INACTIVE');
    assert.deepEqual(targets(b), [true]);
});

test('Une réponse OFF obsolète ne clôt pas la nouvelle commande ON en urgence', () => {
    const b = runningRequest();
    b.commands[0].reply();
    b.step({ on: true });
    b.send({ isRunning: false });
    checkAge(b.step({ on: true }, 30000), 30000, 1);
    b.send(emergency);
    assert.deepEqual(targets(b), [true, false, true]);
    b.commands[1].reply(-8);
    const p = b.step({}, 123);
    checkAge(p, 123, 0);
    assert.equal(p.manual_emergency_diag, 'WAIT_READ');
});

// B5.3.5.3.10.5.4.6.15 — Comparaison de la sortie observée à la consigne.
function pendingTarget(on) {
    const b = runningRequest();
    if (!on) {
        b.commands[0].reply();
        b.step({ on: true });
        b.send({ isRunning: false });
        assert.deepEqual(targets(b), [true, false]);
    }
    return b;
}

function checkObservation(p, expected) {
    assert.equal(p.relay_overdue_observation, expected);
    if (expected !== null) {
        assert.equal(p.relay_command_overdue, 1);
        assert.equal(p.relay_read_status, 'WAIT_READ');
    }
}

for (const target of [true, false]) {
    for (const on of [true, false]) {
        test('Dépassement RPC, consigne ' + target + ' et sortie ' + on, () => {
            const b = pendingTarget(target);
            checkObservation(b.step({ on }, 30000), target === on ? 'MATCH' : 'MISMATCH');
            assert.deepEqual(targets(b), target ? [true] : [true, false]);
            assert.equal(b.inspect('relayCommandPending'), true);
        });
    }
}

test('Lecture lancée avant la commande et reçue après le seuil', () => {
    const b = createBench();
    b.step();
    b.begin();
    b.send(emergency);
    b.advance(30000);
    checkObservation(b.respond({ on: true }), 'WAIT_READ');
});

test('Lecture lancée une milliseconde avant le seuil', () => {
    const b = runningRequest();
    b.begin(29999);
    b.advance(2);
    checkObservation(b.respond(), 'WAIT_READ');
    checkObservation(b.step(), 'MISMATCH');
});

test('Un cycle plus récent est déjà engagé au retour de la lecture', () => {
    const b = runningRequest();
    b.begin(30000);
    b.begin();
    checkObservation(b.respond(), 'WAIT_READ');
    checkObservation(b.respond(), 'MISMATCH');
});

test('La commande change pendant une lecture engagée après le seuil', () => {
    const b = runningRequest();
    b.begin(30000);
    b.send({ isRunning: false });
    b.advance(30000);
    checkObservation(b.respond(), 'WAIT_READ');
    checkObservation(b.step(), 'MATCH');
});

test('Aucune comparaison sans transaction', () => {
    checkObservation(createBench().step(), null);
});

test('Aucune comparaison avant le seuil', () => {
    checkObservation(runningRequest().step({}, 29999), null);
});

test('Acquittement entre le lancement et le retour de la lecture', () => {
    const b = runningRequest();
    b.begin(30000);
    b.commands[0].reply();
    checkObservation(b.respond(), null);
});

for (const [label, sample, expected] of [
    ['échec de lecture RPC', lost, 'UNKNOWN'],
    ['relais absent', { relay: null }, 'UNKNOWN'],
    ['défaut matériel', fault, 'DEVICE_ERROR'],
    ['température invalide et relais exploitable', { inlet: null }, 'MISMATCH']
]) {
    test('Observation après dépassement / ' + label, () => {
        checkObservation(runningRequest().step(sample, 30000), expected);
    });
}

test('Sortie conforme à 0 W, commande toujours en attente', () => {
    const b = runningRequest();
    const p = b.step({ on: true, power: 0 }, 30000);
    checkObservation(p, 'MATCH');
    assert.equal(p.relay_power_w, 0);
    assert.equal(b.inspect('relayCommandPending'), true);
});

// B5.3.5.3.10.5.4.6.16 — Séries d'observations après dépassement RPC.
for (const target of [true, false]) {
    for (const on of [true, false]) {
        test('Série de lectures, consigne ' + target + ' et sortie initiale ' + on, () => {
            const b = pendingTarget(target);
            const first = b.step({ on }, 30000);
            checkObservation(first, target === on ? 'MATCH' : 'MISMATCH');
            assert.equal(first.relay_overdue_count, 1);
            assert.equal(b.step({ on }).relay_overdue_count, 2);
            assert.equal(b.step({ on }).relay_overdue_count, 3);
            assert.equal(b.step({ on: !on }).relay_overdue_count, 1);
            assert.equal(b.step({ on }).relay_overdue_count, 1);
            assert.equal(b.inspect('relayCommandPending'), true);
            assert.deepEqual(targets(b), target ? [true] : [true, false]);
        });
    }
}

for (const [label, sample, next] of [
    ['lecture RPC en échec', lost, 1],
    ['relais absent', { relay: null }, 1],
    ['sortie absente', { relay: {} }, 1],
    ['défaut matériel mémorisé', fault, 0]
]) {
    test('Interruption de série / ' + label, () => {
        const b = runningRequest();
        assert.equal(b.step({}, 30000).relay_overdue_count, 1);
        assert.equal(b.step(sample).relay_overdue_count, 0);
        assert.equal(b.step().relay_overdue_count, next);
    });
}

test('Lecture commencée avant le seuil, première observation différée', () => {
    const b = runningRequest();
    b.begin(29999);
    b.advance(2);
    assert.equal(b.respond().relay_overdue_count, 0);
    assert.equal(b.step().relay_overdue_count, 1);
});

test('Cycle manquant, puis réponse obsolète ignorée', () => {
    const b = runningRequest();
    assert.equal(b.step({}, 30000).relay_overdue_count, 1);
    b.begin();
    b.begin();
    assert.equal(b.respond({}, 1).relay_overdue_count, 1);
    assert.equal(b.respond(), undefined);
    assert.equal(b.step().relay_overdue_count, 2);
});

test('Une lecture du cycle précédent interrompt la série', () => {
    const b = runningRequest();
    assert.equal(b.step({}, 30000).relay_overdue_count, 1);
    b.begin();
    b.begin();
    assert.equal(b.respond().relay_overdue_count, 0);
    assert.equal(b.respond().relay_overdue_count, 1);
});

test('Reconstruire le monitoring ne compte pas une nouvelle lecture', () => {
    const b = runningRequest();
    assert.equal(b.step({}, 30000).relay_overdue_count, 1);
    for (let i = 0; i < 5; i++) {
        const p = b.inspect('buildMonitoring("OK", 0, 0, relayCommandSequence)');
        assert.equal(p.relay_overdue_count, 1);
    }
    assert.equal(b.step().relay_overdue_count, 2);
});

test('Nouvelle commande, nouvelle série indépendante du retour précédent', () => {
    const b = runningRequest();
    assert.equal(b.step({}, 30000).relay_overdue_count, 1);
    b.send({ isRunning: false });
    assert.equal(b.inspect('overdueObservationCount'), 0);
    assert.equal(b.step({}, 30000).relay_overdue_count, 1);
    b.commands[0].reply(-2);
    assert.equal(b.step().relay_overdue_count, 2);
});

test('Compteur inactif avant 30 secondes', () => {
    assert.equal(runningRequest().step({}, 29999).relay_overdue_count, null);
});

for (const code of [0, -9]) {
    test('Fin de série après réponse tardive, code ' + code, () => {
        const b = runningRequest();
        assert.equal(b.step({}, 30000).relay_overdue_count, 1);
        b.commands[0].reply(code);
        assert.equal(b.inspect('overdueObservationCount'), 0);
        assert.equal(b.step().relay_overdue_count, null);
    });
}

test('Une température invalide laisse la série électrique exploitable', () => {
    const b = runningRequest();
    assert.equal(b.step({}, 30000).relay_overdue_count, 1);
    assert.equal(b.step({ inlet: null }).relay_overdue_count, 2);
});

test('Sortie ON maintenue malgré une puissance qui tombe à zéro', () => {
    const b = runningRequest();
    assert.equal(b.step({ on: true }, 30000).relay_overdue_count, 1);
    const p = b.step({ on: true, power: 0 });
    assert.equal(p.relay_overdue_count, 2);
    assert.equal(p.relay_power_w, 0);
});

// B5.3.5.3.10.5.4.6.17 — Durée entre les réponses de la série électrique.
function checkSpan(p, count, ms) {
    assert.equal(p.relay_overdue_count, count);
    assert.equal(p.relay_overdue_span_ms, ms);
}

test('Durée absente avant le seuil de dépassement', () => {
    checkSpan(runningRequest().step({}, 29999), null, null);
});

test('Trois réponses espacées de dix secondes couvrent vingt secondes', () => {
    const b = runningRequest();
    checkSpan(b.step({}, 30000), 1, 0);
    checkSpan(b.step(), 2, 10000);
    checkSpan(b.step(), 3, 20000);
});

test('La durée suit les intervalles réels entre réponses irrégulières', () => {
    const b = runningRequest();
    checkSpan(b.step({}, 35000), 1, 0);
    checkSpan(b.step({}, 3200), 2, 3200);
    checkSpan(b.step({}, 16700), 3, 19900);
});

test('Un recul de l’heure civile ne modifie pas la durée', () => {
    const b = runningRequest();
    b.step({}, 30000);
    b.shiftWallClock(-3600000);
    checkSpan(b.step(), 2, 10000);
});

test('Sans nouvelle lecture, seul le temps d’attente RPC augmente', () => {
    const b = runningRequest();
    b.step({}, 30000);
    b.step();
    b.advance(60000);
    const p = b.inspect('buildMonitoring("OK", 0, 0, relayCommandSequence)');
    checkAge(p, 100000, 1);
    checkSpan(p, 2, 10000);
});

test('Un changement de sortie démarre une série de durée nulle', () => {
    const b = runningRequest();
    b.step({}, 30000);
    b.step();
    checkSpan(b.step({ on: true }), 1, 0);
});

test('Une perte RPC interrompt la mesure de durée', () => {
    const b = runningRequest();
    b.step({}, 30000);
    checkSpan(b.step(lost), 0, null);
    checkSpan(b.step(), 1, 0);
});

test('Un cycle manquant impose une nouvelle origine temporelle', () => {
    const b = runningRequest();
    b.step({}, 30000);
    b.begin();
    b.begin();
    checkSpan(b.respond({}, 1), 1, 0);
});

test('La transaction suivante ne reprend pas la durée précédente', () => {
    const b = runningRequest();
    b.step({}, 30000);
    b.step();
    b.send({ isRunning: false });
    checkSpan(b.step({}, 30000), 1, 0);
});

test('Un acquittement tardif rend la durée inactive', () => {
    const b = runningRequest();
    b.step({}, 30000);
    b.step();
    b.commands[0].reply();
    checkSpan(b.step(), null, null);
});

test('Deux réponses au même instant ne créent aucune durée fictive', () => {
    const b = runningRequest();
    b.step({}, 30000);
    checkSpan(b.step({}, 0), 2, 0);
});

test('La durée inclut le délai de retour de la seconde lecture', () => {
    const b = runningRequest();
    b.step({}, 30000);
    b.begin();
    b.advance(4500);
    checkSpan(b.respond(), 2, 14500);
});

// B5.3.5.3.10.5.4.6.18 — Continuité temporelle des observations électriques.
for (const on of [true, false]) {
    for (const gap of [19999, 20000, 20001, 60000]) {
        test('Intervalle de ' + gap + ' ms, série ' + (on ? 'MATCH' : 'MISMATCH'), () => {
            const b = runningRequest();
            checkSpan(b.step({ on }, 30000), 1, 0);
            const p = b.step({ on }, gap);
            checkObservation(p, on ? 'MATCH' : 'MISMATCH');
            if (gap <= 20000) checkSpan(p, 2, gap);
            else checkSpan(p, 1, 0);
            assert.deepEqual(targets(b), [true]);
            assert.equal(b.inspect('relayCommandPending'), true);
        });
    }
}

test('Nouvelle série après une minute sans réponse puis retour au rythme normal', () => {
    const b = runningRequest();
    b.step({}, 30000);
    checkSpan(b.step({}, 60000), 1, 0);
    checkSpan(b.step(), 2, 10000);
});

test('Le délai de réponse peut rompre la continuité malgré deux cycles consécutifs', () => {
    const b = runningRequest();
    b.step({}, 30000);
    b.begin();
    b.advance(10001);
    checkSpan(b.respond(), 1, 0);
});

test('La limite suit la période de contrôle configurée', () => {
    const b = runningRequest();
    // Injection locale pour isoler le calcul de la limite du mécanisme de configuration.
    b.inspect('CONFIG.CheckIntervalMs = 5000');
    b.step({}, 30000);
    checkSpan(b.step({}, 10000), 2, 10000);
    checkSpan(b.step({}, 10001), 1, 0);
});

test('La limite porte sur chaque intervalle et laisse la durée cumulée dépasser le seuil', () => {
    const b = runningRequest();
    b.step({}, 30000);
    b.step({}, 19000);
    checkSpan(b.step({}, 19000), 3, 38000);
});

// Départ brut critique, sans acquittement ni changement implicite de sortie.
const criticalSample = { out: 96, inlet: 94, body: 47, on: false };
for (const [label, sample, critical, running, expected] of [
    ['faible ΔT, marche au premier cycle', {}, 1, 1, [true]],
    ['fort ΔT, une seule marche', { inlet: 81 }, 1, 1, [true]],
    ['seuil inclus', { out: 90, inlet: 88 }, 1, 1, [true]],
    ['sous le seuil à froid', { out: 89.9, inlet: 87.9 }, 0, 0, []],
    ['reprise logique à 42 W', { on: true, power: 42 }, 1, 1, []],
    ['reprise logique à 0 W', { on: true, power: 0 }, 1, 1, []],
    ['défaut Shelly à faible ΔT', fault, 1, 0, []],
    ['relais absent à faible ΔT, marche unique', { relay: null }, 1, 1, [true]],
    ['relais absent à fort ΔT, marche unique', { inlet: 81, relay: null }, 1, 1, [true]],
    ['puissance seule sans état de sortie', { relay: { apower: 42 } }, 1, 1, [true]],
    ['défaut sans état de sortie', { relay: { errors: ['overtemp'] } }, 1, 0, []],
    ['retour invalide et relais absent', { inlet: null, relay: null }, 1, 0, []],
    ['retour invalide', { inlet: null }, 1, 0, []]
]) {
    test('Départ brut / ' + label, () => {
        const b = createBench();
        for (let cycle = 1; cycle <= 18; cycle++) {
            const p = b.step({ ...criticalSample, ...sample });
            assert.equal(p.critical_outlet_active, critical, 'cycle ' + cycle);
            assert.equal(p.running, running, 'cycle ' + cycle);
            assert.deepEqual(targets(b), expected, 'cycle ' + cycle);
        }
    });
}

test('Départ critique immédiatement après 18 lectures froides', () => {
    const b = createBench();
    for (let i = 0; i < 18; i++) b.step({ out: 50, inlet: 48 });
    assert.deepEqual(targets(b), []);
    const p = b.step(criticalSample);
    assert.equal(p.critical_outlet_active, 1);
    assert.deepEqual(targets(b), [true]);
});

test('Départ critique avec régulation déjà active et relais OFF, aucune réémission', () => {
    const b = runningRequest();
    b.commands[0].reply(0);
    b.step(criticalSample);
    assert.deepEqual(targets(b), [true]);
});

test('Départ critique, seule la lecture du cycle courant déclenche la marche', () => {
    const b = createBench();
    b.begin();
    b.respond(criticalSample);
    assert.deepEqual(targets(b), []);
    b.respond(criticalSample);
    assert.deepEqual(targets(b), [true]);
});

// Urgence avec état du relais indisponible.
const blindSample = { ...criticalSample, relay: null };

test('Sans relais ni demande thermique, aucune marche', () => {
    const b = createBench();
    assert.equal(b.step({ relay: null }).relay_read_status, 'UNKNOWN');
    assert.deepEqual(targets(b), []);
});

test('Échec complet de lecture puis départ critique sans relais', () => {
    const b = createBench();
    b.step(lost);
    assert.deepEqual(targets(b), []);
    b.step(blindSample);
    assert.deepEqual(targets(b), [true]);
});

for (const inlet of [94, 81]) {
    test('Défaut mémorisé puis relais absent à ' + (96 - inlet) + ' °C de ΔT', () => {
        const b = createBench();
        b.step(fault);
        const p = b.step({ ...blindSample, inlet });
        assert.equal(p.relay_device_error, 'overtemp');
        assert.equal(p.running, 0);
        assert.deepEqual(targets(b), []);
        b.step({ ...criticalSample, inlet });
        assert.deepEqual(targets(b), [true]);
    });
}

test('Relais absent à faible ΔT, attendre la réponse du cycle courant', () => {
    const b = createBench();
    b.begin();
    b.respond(blindSample);
    assert.deepEqual(targets(b), []);
    b.respond(blindSample);
    assert.deepEqual(targets(b), [true]);
});

test('Urgence MQTT avant première lecture, aucune répétition au départ critique', () => {
    const b = createBench();
    b.send(emergency);
    assert.deepEqual(targets(b), [true]);
    b.step(blindSample);
    assert.deepEqual(targets(b), [true]);
});

test('Relais déjà ON puis lecture perdue pendant le départ critique, aucun ordre', () => {
    const b = createBench();
    b.step({ ...criticalSample, on: true });
    const p = b.step(blindSample);
    assert.equal(p.running, 1);
    assert.deepEqual(targets(b), []);
});

test('Marche sans observation, retour ON puis perte de lecture, arrêt MQTT refusé', () => {
    const b = createBench();
    const p = b.step(blindSample);
    assert.equal(p.relay, null);
    assert.deepEqual(targets(b), [true]);
    b.commands[0].reply(0);
    b.step({ ...criticalSample, on: true });
    b.step(blindSample, 600000);
    b.send({ isRunning: false });
    assert.deepEqual(targets(b), [true]);
});

// Qualification de la puissance après dépassement RPC, sans réémission.
const noPower = { ...criticalSample, on: true, power: 0 };
const powered = { ...noPower, power: 42 };
const unexpectedPower = { ...powered, on: false };

function pendingCriticalStart() {
    const b = createBench();
    b.step(blindSample);
    assert.deepEqual(targets(b), [true]);
    return b;
}

function checkPowerFault(b, packet, active = null) {
    assert.equal(packet.power_fault_active, active);
    assert.equal(packet.retry_simulated, 0);
    assert.deepEqual(targets(b), [true]);
}

for (const [label, sample, expected] of [
    ['ON à 0 W', noPower, 'NO_POWER'],
    ['OFF à 42 W', unexpectedPower, 'UNEXPECTED_POWER'],
    ['ON à 42 W', powered, null],
    ['OFF à 0 W', criticalSample, null],
    ['relais absent', blindSample, null]
]) {
    test('Puissance sans acquittement à 49 999 puis 50 000 ms / ' + label, () => {
        const b = pendingCriticalStart();
        // Lectures juste avant et au seuil RPC, puis juste avant la confirmation.
        for (const ms of [10000, 10000, 9999, 1, 10000, 9999])
            checkPowerFault(b, b.step(sample, ms));
        const p = b.step(sample, 1);
        checkPowerFault(b, p, expected);
        assert.equal(p.power_fault_latched, expected);
        assert.equal(p.relay_command_pending_ms, 50000);
        const next = b.step(sample);
        checkPowerFault(b, next, expected);
        assert.equal(next.power_fault_revision, p.power_fault_revision);
    });
}

for (const [label, sample] of [
    ['échec RPC', lost],
    ['relais absent', blindSample],
    ['puissance absente', { ...noPower, power: null }],
    ['puissance négative', { ...noPower, power: -1 }],
    ['puissance normale', powered],
    ['inversion de sortie', unexpectedPower],
    ['défaut Shelly mémorisé', { ...noPower, ...fault }]
]) {
    test('Interruption de la qualification sans acquittement / ' + label, () => {
        const b = pendingCriticalStart();
        b.step(noPower, 30000);
        b.step(noPower);
        checkPowerFault(b, b.step(sample));
        checkPowerFault(b, b.step(noPower));
        checkPowerFault(b, b.step(noPower));
        const p = b.step(noPower);
        checkPowerFault(b, p, sample.errors ? null : 'NO_POWER');
        assert.equal(p.relay_device_error, sample.errors ? 'overtemp' : null);
    });
}

for (const ms of [20000, 20001]) {
    test('Continuité du défaut de puissance après un intervalle de ' + ms + ' ms', () => {
        const b = pendingCriticalStart();
        b.step(noPower, 30000);
        checkPowerFault(b, b.step(noPower, ms), ms === 20000 ? 'NO_POWER' : null);
    });
}

test('Une lecture lancée avant le seuil RPC ne démarre pas la temporisation électrique', () => {
    const b = pendingCriticalStart();
    b.begin(29999);
    b.advance(10001);
    checkPowerFault(b, b.respond(noPower));
    checkPowerFault(b, b.step(noPower));
    checkPowerFault(b, b.step(noPower));
    checkPowerFault(b, b.step(noPower), 'NO_POWER');
});

test('Un cycle manquant impose une nouvelle temporisation électrique', () => {
    const b = pendingCriticalStart();
    b.step(noPower, 30000);
    b.begin();
    b.begin();
    checkPowerFault(b, b.respond(noPower, 1));
    b.respond(noPower);
    checkPowerFault(b, b.step(noPower));
    checkPowerFault(b, b.step(noPower), 'NO_POWER');
});

test('Rétablissement sans acquittement, conservation du défaut mémorisé', () => {
    const b = pendingCriticalStart();
    b.step(noPower, 30000);
    checkPowerFault(b, b.step(noPower, 20000), 'NO_POWER');
    checkPowerFault(b, b.step(powered), 'NO_POWER');
    const p = b.step(powered, 20000);
    checkPowerFault(b, p);
    assert.equal(p.power_fault_latched, 'NO_POWER');
    assert.equal(p.power_fault_revision, 1);
});

for (const code of [0, -1]) {
    test('Réponse tardive pendant une lecture de puissance, code ' + code, () => {
        const b = pendingCriticalStart();
        b.step(noPower, 30000);
        b.step(noPower);
        b.begin();
        b.commands[0].reply(code);
        const p = b.respond(noPower);
        checkPowerFault(b, p);
        assert.equal(p.relay_command_pending_ms, null);
        checkPowerFault(b, b.step(noPower));
        checkPowerFault(b, b.step(noPower));
        checkPowerFault(b, b.step(noPower), 'NO_POWER');
    });
}

// Conformité observée avant acquittement et diagnostic après réponse RPC.
const relayDiagnostic = b => b.inspect('getRelayDiagnostic()');

for (const target of [true, false]) {
    for (const [ms, match, expected] of [
        [29999, true, 'MISMATCH'],
        [30000, true, 'CHANGED'],
        [30000, false, 'MISMATCH']
    ]) {
        const on = match ? target : !target;
        test('Mémoire RPC à ' + ms + ' ms, cible ' + target + ', sortie ' + on, () => {
            const b = pendingTarget(target);
            b.step({ on }, ms);
            assert.equal(relayDiagnostic(b), 'PENDING');
            b.commands.at(-1).reply();
            assert.equal(relayDiagnostic(b), 'WAIT_READ');
            b.step({ on: !target });
            assert.equal(relayDiagnostic(b), expected);
            assert.deepEqual(targets(b), target ? [true] : [true, false]);
        });
    }
}

test('Départ critique, quatre lectures conformes puis arrêt après acquittement tardif', () => {
    const b = pendingCriticalStart();
    let p;
    for (let i = 0; i < 6; i++) p = b.step(powered);
    assert.equal(p.relay_overdue_count, 4);
    assert.equal(relayDiagnostic(b), 'PENDING');
    b.commands[0].reply();
    b.step(criticalSample);
    assert.equal(relayDiagnostic(b), 'CHANGED');
    assert.deepEqual(targets(b), [true]);
});

for (const [label, sample, expected] of [
    ['défaut Shelly', { on: true, ...fault }, 'MISMATCH'],
    ['relais absent', { relay: null }, 'MISMATCH'],
    ['échec de lecture', lost, 'MISMATCH'],
    ['sortie ON à 0 W', { on: true, power: 0 }, 'CHANGED']
]) {
    test('Mémoire de la sortie avant acquittement / ' + label, () => {
        const b = runningRequest();
        b.step(sample, 30000);
        b.commands[0].reply();
        b.step();
        assert.equal(relayDiagnostic(b), expected);
    });
}

test('Une réponse du cycle précédent ne valide pas la cible', () => {
    const b = runningRequest();
    b.begin(30000);
    b.begin();
    b.respond({ on: true });
    b.respond();
    b.commands[0].reply();
    b.step();
    assert.equal(relayDiagnostic(b), 'MISMATCH');
});

test('Une erreur RPC tardive reste prioritaire sur la conformité observée', () => {
    const b = runningRequest();
    b.step({ on: true }, 30000);
    b.commands[0].reply(-1);
    b.step();
    assert.equal(relayDiagnostic(b), 'RPC_ERROR');
});

test('La commande OFF ne reprend pas la conformité de la commande ON précédente', () => {
    const b = runningRequest();
    b.step({ on: true }, 30000);
    b.send({ isRunning: false });
    assert.deepEqual(targets(b), [true, false]);
    b.commands[0].reply();
    assert.equal(relayDiagnostic(b), 'PENDING');
    b.commands[1].reply();
    b.step({ on: true });
    assert.equal(relayDiagnostic(b), 'MISMATCH');
});

test('Une lecture en cours lors de la réponse RPC ne valide pas la cible', () => {
    const b = runningRequest();
    b.begin(30000);
    b.commands[0].reply();
    b.respond({ on: true });
    b.step();
    assert.equal(relayDiagnostic(b), 'MISMATCH');
});

test('Une perte de lecture conserve la conformité déjà observée', () => {
    const b = runningRequest();
    b.step({ on: true }, 30000);
    b.step({ relay: null });
    b.commands[0].reply();
    b.step();
    assert.equal(relayDiagnostic(b), 'CHANGED');
});

test('Après acquittement immédiat, la conformité reste mémorisée', () => {
    const b = runningRequest();
    b.commands[0].reply();
    b.step({ on: true });
    assert.equal(relayDiagnostic(b), 'MATCH');
    b.step();
    assert.equal(relayDiagnostic(b), 'CHANGED');
});

// Fin d’épisode et réarmement de la tentative simulée.
const retryOn = { on: true, power: 42 };
const endEmergency = { isEmergency: false };

function consumedRetry() {
    const b = createBench();
    b.step();
    b.send(emergency);
    b.commands[0].reply();
    assert.equal(b.step().retry_simulated, 1);
    b.send(endEmergency);
    return b;
}

function checkRetry(b, sample, expected, ms = 10000) {
    const p = b.step(sample, ms);
    assert.equal(p.retry_simulated, expected);
    assert.deepEqual(targets(b), [true]);
    return p;
}

test('Deux urgences séparées par un retour stable, sans nouvel ordre ON', () => {
    const b = consumedRetry();
    checkRetry(b, retryOn, 1);
    checkRetry(b, retryOn, 0);
    b.send(emergency);
    checkRetry(b, {}, 1);
    checkRetry(b, retryOn, 1);
});

for (const ms of [0, 9999, 10000, 20000, 20001]) {
    test('Réarmement après ' + ms + ' ms de stabilité observée', () => {
        const b = consumedRetry();
        checkRetry(b, retryOn, 1);
        checkRetry(b, retryOn, ms >= 10000 && ms <= 20000 ? 0 : 1, ms);
    });
}

for (const [label, sample] of [
    ['échec RPC', lost],
    ['relais absent', { relay: null }],
    ['sortie discordante', { on: false }],
    ['absence de consommation', { on: true, power: 0 }],
    ['mesure indisponible', { on: true, power: null }],
    ['retour invalide', { inlet: null }],
    ['départ critique', powered],
    ['défaut Shelly', { ...retryOn, ...fault }]
]) {
    test('Réarmement interrompu / ' + label, () => {
        const b = consumedRetry();
        checkRetry(b, retryOn, 1);
        checkRetry(b, sample, 1);
        checkRetry(b, retryOn, 1);
    });
}

test('Urgence MQTT entre deux cycles, nouvelle période de stabilité', () => {
    const b = consumedRetry();
    checkRetry(b, retryOn, 1);
    b.send(emergency);
    b.send(endEmergency);
    checkRetry(b, retryOn, 1);
    checkRetry(b, retryOn, 0);
});

test('Le réarmement conserve le défaut électrique mémorisé et son inhibition', () => {
    const b = consumedRetry();
    for (let i = 0; i < 3; i++) checkRetry(b, { on: true, power: 0 }, 1);
    for (let i = 0; i < 3; i++) checkRetry(b, retryOn, 1);
    const p = checkRetry(b, retryOn, 0);
    assert.equal(p.power_fault_active, null);
    assert.equal(p.power_fault_latched, 'NO_POWER');
    b.send(emergency);
    checkRetry(b, {}, 0);
});

test('Un défaut Shelly passé interdit une nouvelle tentative malgré le réarmement', () => {
    const b = consumedRetry();
    checkRetry(b, { ...retryOn, ...fault }, 1);
    checkRetry(b, retryOn, 1);
    const p = checkRetry(b, retryOn, 0);
    assert.equal(p.retry_device_error_seen, 1);
    b.send(emergency);
    checkRetry(b, {}, 0);
});

test('Un cycle manquant empêche le réarmement', () => {
    const b = consumedRetry();
    checkRetry(b, retryOn, 1);
    b.begin();
    b.begin();
    assert.equal(b.respond(retryOn, 1).retry_simulated, 1);
});

test('Une commande OFF acquittée impose une nouvelle période de stabilité', () => {
    const b = consumedRetry();
    checkRetry(b, retryOn, 1);
    b.send({ isRunning: false });
    assert.deepEqual(targets(b), [true, false]);
    b.commands[1].reply();
    assert.equal(b.step().retry_simulated, 1);
    assert.equal(b.step().retry_simulated, 0);
    assert.deepEqual(targets(b), [true, false]);
});

// .22 — redémarrage en cours de régulation, stockage conservé.
function storedFault(sample) {
    const b = pendingCriticalStart();
    b.commands[0].reply();
    b.step(sample);
    b.step(sample);
    const p = b.step(sample);
    assert.ok(p.power_fault_latched);
    return { b, p };
}

for (const reboot of [false, true]) {
    const mode = reboot ? 'Redémarrage du module' : 'Relance du script';

    test(mode + ' / horloges, session et isolation du stockage', () => {
        const b = createBench();
        const p = b.step();
        b.advance(12345);
        b.shiftWallClock(-500);
        const next = b.restart({ reboot });
        assert.equal(next.inspect('Date.now()'), b.inspect('Date.now()'));
        assert.equal(next.inspect('Shelly.getUptimeMs()'), reboot ? 0 : b.inspect('Shelly.getUptimeMs()'));
        const q = next.step();
        assert.equal(q.manual_session, String(Number(p.manual_session) + 1));
        assert.equal(next.restart({ reboot }).step().manual_session, String(Number(p.manual_session) + 2));
        assert.equal(createBench().step().manual_session, p.manual_session);
    });

    for (const [label, sample, expected] of [
        ['ON observé', powered, []],
        ['OFF observé', criticalSample, [true]],
        ['sortie inconnue', blindSample, [true]],
        ['défaut Shelly actuel', { ...criticalSample, ...fault }, []]
    ]) {
        test(mode + ' / départ critique et ' + label, () => {
            const b = pendingCriticalStart();
            b.step(powered, 30000);
            const next = b.restart({ reboot });
            const p = next.step(sample);
            assert.equal(p.relay_overdue_count, null);
            assert.equal(p.retry_simulated, 0);
            assert.equal(p.relay_command_pending_ms, expected.length ? 0 : null);
            assert.deepEqual(targets(next), expected);
            next.step(sample);
            assert.deepEqual(targets(next), expected);
            assert.deepEqual(targets(b), [true]);
        });
    }

    for (const [sample, name] of [[noPower, 'NO_POWER'], [unexpectedPower, 'UNEXPECTED_POWER']]) {
        test(mode + ' / restauration et inhibition sur ' + name, () => {
            const { b, p } = storedFault(sample);
            const next = b.restart({ reboot });
            assert.equal(p.power_fault_latched, name);
            assert.equal(next.step(criticalSample).power_fault_latched, name);
            next.commands[0].reply();
            const q = next.step(criticalSample);
            assert.equal(q.power_fault_revision, p.power_fault_revision);
            assert.equal(q.power_fault_latched, name);
            assert.equal(q.power_storage_valid, 1);
            assert.equal(q.retry_simulated, 0);
            assert.deepEqual(targets(next), [true]);
        });
    }

    test(mode + ' / acquittement de maintenance lié à la session et à la révision', () => {
        const { b, p } = storedFault(noPower);
        const next = b.restart({ reboot });
        const q = next.step();
        const revision = q.power_fault_revision;
        const session = q.manual_session;
        next.send({ ackPowerFault: { session: p.manual_session, revision } });
        assert.equal(next.step().power_fault_latched, 'NO_POWER');
        next.send({ ackPowerFault: { session, revision: revision - 1 } });
        assert.equal(next.step().power_fault_latched, 'NO_POWER');
        next.send({ ackPowerFault: { session, revision } });
        assert.equal(next.step().power_fault_latched, null);
        const restored = next.restart({ reboot }).step();
        assert.equal(restored.power_fault_latched, null);
        assert.equal(restored.power_fault_revision, revision);
        assert.deepEqual(targets(next), []);
    });

    test(mode + ' / ancienne réponse RPC et nouvelle commande de même séquence', () => {
        const b = pendingCriticalStart();
        const next = b.restart({ reboot });
        next.step(criticalSample);
        assert.equal(b.commands[0].sequence, next.commands[0].sequence);
        b.commands[0].reply(-1);
        assert.equal(next.step(criticalSample).relay_command_pending_ms, 10000);
        next.commands[0].reply();
        assert.equal(next.step(powered).relay_command_pending_ms, null);
        assert.deepEqual(targets(next), [true]);
    });
}

test('Stockage de défaut illisible au démarrage, aucune tentative simulée', () => {
    const b = createBench();
    b.inspect('Script.storage.setItem("powerFault", "{")');
    const next = b.restart({ reboot: true });
    assert.equal(next.step(criticalSample).power_storage_valid, 0);
    next.commands[0].reply();
    assert.equal(next.step(criticalSample).retry_simulated, 0);
    assert.deepEqual(targets(next), [true]);
});

// .22.1 — persistance et vérification des écritures de la tentative simulée.
function trackRetryWrites(b) {
    b.inspect(`
        let writes = [];
        let originalSet = Script.storage.setItem;
        Script.storage.setItem = function(key, value) {
            if (key === "retryUsed") writes.push(value);
            return originalSet(key, value);
        };
    `);
}

for (const reboot of [false, true]) {
    test('Tentative consommée restaurée en urgence, reboot=' + reboot, () => {
        const b = consumedRetry().restart({ reboot });
        trackRetryWrites(b);
        const first = b.step(criticalSample);
        assert.equal(first.retry_storage_valid, 1);
        assert.equal(first.retry_simulated, 1);
        b.commands[0].reply();
        checkRetry(b, criticalSample, 1);
        assert.equal(b.inspect('writes.length'), 0);
        assert.equal(b.inspect('Script.storage.getItem("retryUsed")'), '1');
    });

    test('Nouvelle période stable complète après reprise, reboot=' + reboot, () => {
        const b = consumedRetry();
        checkRetry(b, retryOn, 1);
        const next = b.restart({ reboot });
        assert.equal(next.step().retry_simulated, 1);
        assert.equal(next.step().retry_simulated, 0);
        assert.equal(next.inspect('Script.storage.getItem("retryUsed")'), '0');
        assert.equal(next.restart({ reboot }).step().retry_simulated, 0);
    });
}

test('Tentative illisible, démarrage aveugle préservé', () => {
    const b = createBench();
    b.inspect('Script.storage.setItem("retryUsed","x")');
    const next = b.restart();
    const p = next.step(blindSample);
    assert.equal(p.retry_storage_valid, 0);
    assert.equal(p.power_storage_valid, 1);
    next.commands[0].reply();
    checkRetry(next, criticalSample, 0);
});

for (const action of ['throw Error()', 'return']) {
    test('Échec de consommation, setItem ' + action, () => {
        const b = pendingCriticalStart();
        b.commands[0].reply();
        b.inspect('Script.storage.setItem = function(){' + action + '}');
        const p = checkRetry(b, criticalSample, 0);
        assert.equal(p.retry_storage_valid, 0);
        assert.equal(p.power_storage_valid, 1);
    });
}

test('Échec du réarmement, consommation conservée', () => {
    const b = consumedRetry();
    b.inspect('Script.storage.setItem = function(){}');
    checkRetry(b, retryOn, 1);
    assert.equal(checkRetry(b, retryOn, 1).retry_storage_valid, 0);
    assert.equal(b.restart().step().retry_simulated, 1);
});

test('Deux écritures par cycle complet', () => {
    const b = createBench();
    trackRetryWrites(b);
    b.step();
    b.send(emergency);
    b.commands[0].reply();
    for (let i = 0; i < 5; i++) checkRetry(b, {}, 1);
    b.send(endEmergency);
    for (let i = 0; i < 5; i++) checkRetry(b, retryOn, i === 0 ? 1 : 0);
    assert.equal(b.inspect('writes.join(",")'), '1,0');
});

// .22.2 — mémoire des erreurs Shelly et acquittement de maintenance.
function deviceAck(p) {
    return { ackDeviceFault: { session: p.manual_session, revision: p.device_fault_revision } };
}

for (const reboot of [false, true]) {
    test('Défaut Shelly restauré et acquittement persistant, reboot=' + reboot, () => {
        const b = createBench();
        const p = b.step(fault);
        const next = b.restart({ reboot });
        const q = next.step();
        assert.equal(q.relay_device_error, null);
        assert.equal(q.device_fault_latched, 'overtemp');
        assert.equal(q.retry_device_error_seen, 1);
        assert.equal(q.device_fault_revision, p.device_fault_revision);
        next.send(deviceAck(p));
        assert.equal(next.step().device_fault_latched, 'overtemp');
        next.send(deviceAck(q));
        assert.equal(next.step().retry_device_error_seen, 0);
        const r = next.restart({ reboot }).step();
        assert.equal(r.device_fault_latched, null);
        assert.equal(r.device_fault_revision, p.device_fault_revision);
        assert.deepEqual(targets(next), []);
    });

    test('Départ à l’aveugle préservé et tentative inhibée, reboot=' + reboot, () => {
        const b = createBench();
        b.step(fault);
        const next = b.restart({ reboot });
        next.step(blindSample);
        next.commands[0].reply();
        assert.equal(checkRetry(next, criticalSample, 0).retry_device_error_seen, 1);
    });
}

for (const [label, sample] of [
    ['défaut actif', fault], ['relais absent', { relay: null }], ['champ nul', { errors: null }],
    ['RPC en erreur', lost], ['sortie inconnue', { relay: {} }], ['champ invalide', { errors: {} }]
]) {
    test('Acquittement Shelly refusé, ' + label, () => {
        const b = createBench();
        const p = b.step(fault);
        b.step();
        b.step(sample);
        b.send(deviceAck(b.monitoring.at(-1)));
        assert.equal(b.step().device_fault_latched, p.device_fault_latched);
    });
}

test('Acquittement Shelly refusé pendant une lecture ou une commande', () => {
    const b = createBench();
    const p = b.step(fault);
    b.step();
    b.begin();
    b.send(deviceAck(p));
    assert.equal(b.respond().device_fault_latched, 'overtemp');
    b.send(start);
    assert.deepEqual(targets(b), [true]);
    b.send(deviceAck(p));
    assert.equal(b.step().device_fault_latched, 'overtemp');
});

test('Révision Shelly stable puis incrémentée sur changement et réapparition', () => {
    const b = createBench();
    const p = b.step(fault);
    assert.equal(p.device_fault_revision, 1);
    assert.equal(b.step(fault).device_fault_revision, 1);
    const other = { errors: ['overpower'] };
    const q = b.step(other);
    assert.equal(q.device_fault_revision, 2);
    b.step();
    assert.equal(b.step(other).device_fault_revision, 3);
    b.step();
    b.send(deviceAck(q));
    assert.equal(b.step().device_fault_latched, 'overpower');
});

test('Échec de persistance de l’acquittement Shelly', () => {
    const b = createBench();
    const p = b.step(fault);
    b.step();
    b.inspect('Script.storage.setItem = function() {}');
    b.send(deviceAck(p));
    const q = b.step();
    assert.equal(q.device_storage_valid, 0);
    assert.equal(q.device_fault_latched, 'overtemp');
    assert.equal(q.power_storage_valid, 1);
    assert.equal(b.restart().step().device_fault_latched, 'overtemp');
});

test('Mémoire Shelly illisible, inhibition indépendante', () => {
    const b = createBench();
    b.inspect('Script.storage.setItem("deviceFault", "{")');
    const next = b.restart();
    const p = next.step(blindSample);
    assert.equal(p.device_storage_valid, 0);
    assert.equal(p.retry_storage_valid, 1);
    assert.equal(p.power_storage_valid, 1);
    next.commands[0].reply();
    checkRetry(next, criticalSample, 0);
});

for (const deviceFirst of [true, false]) {
    test('Indépendance des deux acquittements, Shelly en premier=' + deviceFirst, () => {
        const { b } = storedFault(noPower);
        const next = b.restart();
        next.step(fault);
        const p = next.step();
        const power = { ackPowerFault: { session: p.manual_session, revision: p.power_fault_revision } };
        next.send(deviceFirst ? deviceAck(p) : power);
        const q = next.step();
        assert.equal(q.device_fault_latched, deviceFirst ? null : 'overtemp');
        assert.equal(q.power_fault_latched, deviceFirst ? 'NO_POWER' : null);
        next.send(deviceFirst ? power : deviceAck(p));
        const r = next.restart().step();
        assert.equal(r.power_fault_latched, null);
        assert.equal(r.device_fault_latched, null);
    });
}

test('Acquittement Shelly sans réarmement de la tentative consommée', () => {
    const b = consumedRetry();
    b.step(fault);
    const p = b.step({ errors: [] });
    b.send(deviceAck(p));
    const q = b.restart().step(criticalSample);
    assert.equal(q.device_fault_latched, null);
    assert.equal(q.retry_simulated, 1);
});

// .22.3 — croisement des défauts, des transactions et des redémarrages.
function powerAck(p) {
    return { ackPowerFault: { session: p.manual_session, revision: p.power_fault_revision } };
}

function bothFaults(sample, reboot) {
    const { b, p } = storedFault(sample);
    const q = b.step({ ...sample, ...fault });
    assert.equal(q.power_fault_latched, p.power_fault_latched);
    assert.equal(q.device_fault_latched, 'overtemp');
    return b.restart({ reboot });
}

function checkBoth(p, name) {
    assert.equal(p.power_fault_latched, name);
    assert.equal(p.device_fault_latched, 'overtemp');
    assert.equal(p.retry_simulated, 0);
}

for (const [sample, name] of [[noPower, 'NO_POWER'], [unexpectedPower, 'UNEXPECTED_POWER']]) {
    for (const reboot of [false, true]) {
        const mode = reboot ? 'module' : 'script';
        test(name + ' et overtemp / reprise critique du ' + mode + ' et réponse ON tardive', () => {
            const b = bothFaults(sample, reboot);
            const first = b.step(blindSample);
            checkBoth(first, name);
            assert.deepEqual(targets(b), [true]);
            const overdue = b.step(powered, 30000);
            assert.equal(overdue.relay_command_overdue, 1);
            b.send(powerAck(overdue));
            b.send(deviceAck(overdue));
            checkBoth(b.step(powered), name);
            b.commands[0].reply();
            b.send(powerAck(overdue));
            b.send(deviceAck(overdue));
            checkBoth(b.step(criticalSample), name);
            b.commands[0].reply(-1);
            checkBoth(b.step(criticalSample), name);
            assert.deepEqual(targets(b), [true]);
        });

        for (const deviceFirst of [true, false]) {
            const first = deviceFirst ? deviceAck : powerAck;
            const second = deviceFirst ? powerAck : deviceAck;
            test(name + ' et overtemp / ' + mode + ' / inhibition restante après ' + first.name, () => {
                const b = bothFaults(sample, reboot);
                const p = b.step(criticalSample);
                b.commands[0].reply();
                checkBoth(b.step(criticalSample), name);
                b.send(first(p));
                const q = checkRetry(b, criticalSample, 0);
                assert.equal(q.power_fault_latched, deviceFirst ? name : null);
                assert.equal(q.device_fault_latched, deviceFirst ? null : 'overtemp');
                const next = b.restart({ reboot });
                const r = next.step(criticalSample);
                next.commands[0].reply();
                next.send(second(q));
                const s = checkRetry(next, criticalSample, 0);
                assert.equal(s.power_fault_latched, q.power_fault_latched);
                assert.equal(s.device_fault_latched, q.device_fault_latched);
                next.send(second(r));
                const t = checkRetry(next, criticalSample, 1);
                assert.equal(t.power_fault_latched, null);
                assert.equal(t.device_fault_latched, null);
                checkRetry(next, criticalSample, 1);
            });
        }
    }
}

for (const [sample, name] of [[noPower, 'NO_POWER'], [unexpectedPower, 'UNEXPECTED_POWER']]) {
    for (const late of [false, true]) {
        test(name + ' / double acquittement pendant lecture ' + (late ? 'en retard' : 'en cours'), () => {
            const b = bothFaults(sample, true);
            const p = b.step();
            checkBoth(p, name);
            b.begin();
            if (late) {
                b.begin();
                checkBoth(b.respond(), name);
            }
            assert.equal(b.inspect('getRelayReadStatus()'), 'WAIT_READ');
            b.send(deviceAck(p));
            b.send(powerAck(p));
            const q = b.respond(lost);
            assert.equal(q.device_fault_latched, 'overtemp');
            checkBoth(q, name);
            const fresh = b.step();
            b.send(powerAck(fresh));
            b.send(deviceAck(fresh));
            const cleared = b.restart().step();
            assert.equal(cleared.device_fault_latched, null);
            assert.equal(cleared.power_fault_latched, null);
            assert.deepEqual(targets(b), []);
        });
    }
}

for (const reboot of [false, true]) {
    test('Réarmement après double défaut et reprise, reboot=' + reboot, () => {
        const b = consumedRetry();
        for (let i = 0; i < 3; i++) b.step({ ...noPower, ...fault });
        const next = b.restart({ reboot });
        const p = next.step();
        assert.equal(p.retry_simulated, 1);
        assert.equal(p.power_fault_latched, 'NO_POWER');
        assert.equal(p.device_fault_latched, 'overtemp');
        const q = next.step();
        checkBoth(q, 'NO_POWER');
        const last = next.restart({ reboot });
        const r = last.step(blindSample);
        checkBoth(r, 'NO_POWER');
        last.commands[0].reply();
        checkBoth(last.step(criticalSample), 'NO_POWER');
        assert.deepEqual(targets(last), [true]);
    });
}

// B5.4 — Profils synthétiques. Le prochain cycle complète la fenêtre de 18 mesures.
function thermalRun(sample) {
    const b = createBench();
    b.step({ ...sample, on: false });
    b.send(start);
    b.commands[0].reply();
    for (let i = 0; i < 15; i++) b.step(sample);
    assert.equal(b.step(sample).thermal_window_ready, 0);
    return b;
}

const warmOutlet = { on: true, out: 75, inlet: 72.9, body: 54.7 };
const hotOutlet = { on: true, out: 79.3, inlet: 77.2, body: 54.7 };

const criticalOutlet = { on: true, out: 90, inlet: 87.9, body: 54.7 };

for (const [initial, final, critical] of [
    [warmOutlet, warmOutlet, false],
    [warmOutlet, hotOutlet, false],
    [hotOutlet, hotOutlet, false],
    [hotOutlet, criticalOutlet, true]
]) {
    test('B5.4.1 — Dernier cycle du palier 4, ' + initial.out + ' → ' + final.out + ' °C', () => {
        const b = thermalRun(initial);
        // 20 min de stagnation, puis quatre paliers de 10 min à ΔT constant.
        for (let cycle = 1; cycle < 360; cycle++) {
            const p = b.step(initial);
            assert.equal(p.critical_outlet_active, 0);
            assert.equal(p.extinction_step, Math.max(0, Math.floor(cycle / 60) - 1));
        }
        assert.deepEqual(targets(b), [true]);
        const p = b.step(final);
        assert.equal(p.extinction_step, 0);
        assert.equal(p.stability, 0);
        assert.equal(p.critical_outlet_active, Number(critical));
        assert.equal(p.emergency_delta, 0);
        assert.equal(b.inspect('isExtinguished'), !critical);
        assert.deepEqual(targets(b), critical ? [true] : [true, false]);
    });
}

test('B5.4.1 — Départ critique à 90 °C pendant une heure, aucune stagnation cumulée', () => {
    const b = thermalRun(criticalOutlet);
    for (let i = 0; i < 360; i++) {
        const p = b.step(criticalOutlet);
        assert.equal(p.critical_outlet_active, 1);
        assert.equal(p.emergency_delta, 0);
        assert.equal(p.stability, 0);
        assert.equal(p.extinction_step, 0);
    }
    assert.equal(b.inspect('isExtinguished'), false);
    assert.deepEqual(targets(b), [true]);
});

for (const [id, sample, hold, entersAtFour] of [
    ['B5.4.2', { on: true, out: 63.4, inlet: 60, body: 48.4 }, 16, true],
    ['B5.4.3', { on: true, out: 65.5, inlet: 61, body: 47.8 }, 27, false]
]) {
    test(id + ' — La pente du corps interrompt le palier 1 à ΔT constant', () => {
        const b = thermalRun(sample);
        b.configure({ StabilityMinDelta: 5.5 });
        assert.equal(b.inspect('CONFIG.StabilityMinDelta'), 5.5);
        for (let i = 1; i <= 120 + hold; i++)
            assert.equal(b.step(sample).extinction_step, i < 120 ? 0 : 1);

        // +0,9 °C en 170 s. La pente franchit 0,30 °C/min au dernier cycle.
        for (let i = 1; i <= 17; i++) {
            const p = b.step({ ...sample, body: sample.body + 0.9 * i / 17 });
            assert.equal(p.extinction_step, i < 17 ? 1 : 0);
            if (i === 17) {
                assert.ok(p.body_slope > 0.30);
                assert.equal(p.extinction_interrupted_at_step, 1);
                assert.equal(p.stability, 0);
            }
        }
        assert.deepEqual(targets(b), [true]);
        assert.equal(b.inspect('isExtinguished'), false);
    });

    test(id + ' — Même plateau avec un seuil de stagnation de 4 °C', () => {
        const b = thermalRun(sample);
        assert.equal(b.inspect('CONFIG.StabilityMinDelta'), 4);
        for (let i = 1; i <= 120; i++) {
            const p = b.step(sample);
            assert.equal(p.extinction_step, entersAtFour && i === 120 ? 1 : 0);
            if (!entersAtFour) assert.equal(p.stability, 0);
        }
        assert.deepEqual(targets(b), [true]);
    });
}

// B5.4.4 — Isoler le verrou hérité du palier 4 (sa pose est testée en B5.4.1).
function relightWindow(locked, meanBody, slope) {
    const b = createBench();
    if (locked) b.inspect('isExtinguished = true');
    // Rampe centrée sur la température publiée, avec six mesures par minute.
    let p;
    for (let i = 0; i < 18; i++) {
        const body = meanBody + (i - 8.5) * slope / 6;
        p = b.step({ out: 41.3, inlet: 33.1, body });
    }
    assert.equal(p.thermal_window_ready, 1);
    assert.ok(Math.abs(p.body_temp - meanBody) < 0.001);
    assert.ok(Math.abs(p.body_slope - slope) < 0.001);
    assert.ok(Math.abs(p.delta - 8.2) < 0.001);
    return { b, p };
}

test('B5.4.4 — Le relais externe ON puis OFF ne lève pas le verrou', () => {
    const b = createBench();
    b.inspect('isExtinguished = true');
    for (const on of [false, true, false]) {
        const p = b.step({ out: 35.3, inlet: 35.1, body: 27.1, on });
        assert.equal(p.relay, Number(on));
        assert.equal(p.running, 0);
        assert.equal(b.inspect('isExtinguished'), true);
    }
    assert.deepEqual(targets(b), []);
});

for (const locked of [true, false]) {
    const state = locked ? 'avec verrou' : 'sans verrou';
    test('B5.4.4 — Gain de 0,3 °C puis reprise MQTT ' + state, () => {
        const { b, p } = relightWindow(locked, 33.4, 1);
        assert.equal(p.restart_candidate, 0);
        assert.equal(p.running, 0);
        assert.deepEqual(targets(b), []);
        assert.equal(b.inspect('isExtinguished'), locked);

        b.send(start);
        assert.deepEqual(targets(b), [true]);
        assert.equal(b.inspect('isExtinguished'), false);
        b.commands[0].reply();
        const next = b.step({ out: 41.5, inlet: 33, body: 33.6, on: true });
        assert.equal(next.running, 1);
        assert.equal(next.relay, 1);
        assert.deepEqual(targets(b), [true]);
    });

    test('B5.4.4 — Chauffe normale et gain suffisant ' + state, () => {
        const { b, p } = relightWindow(locked, 39, 0.4);
        assert.equal(p.restart_candidate, locked ? 1 : 0);
        assert.equal(p.running, locked ? 0 : 1);
        assert.deepEqual(targets(b), locked ? [] : [true]);
    });
}

test('B5.4.4 — Chauffe rapide et gain de 1,2 °C malgré le verrou', () => {
    const { b, p } = relightWindow(true, 34.3, 1);
    assert.equal(p.restart_candidate, 0);
    assert.equal(p.running, 1);
    assert.equal(b.inspect('isExtinguished'), false);
    assert.deepEqual(targets(b), [true]);
});

// B5.4.5 — Modification MQTT après 107 cycles de stagnation (17 min 50 s).
for (const delta of [4, 4.2]) {
    test('B5.4.5 — Seuil de 5 à 4 °C en observation, ΔT = ' + delta, () => {
        const sample = { on: true, out: 65 + delta, inlet: 65, body: 48.6 };
        const b = thermalRun(sample);
        b.configure({ StabilityMinDelta: 5 });
        assert.equal(b.inspect('CONFIG.StabilityMinDelta'), 5);
        let p;
        for (let i = 0; i < 107; i++) p = b.step(sample);
        assert.equal(p.stability, 107 / 6);
        b.configure({ StabilityMinDelta: 4.5 });
        b.configure({ StabilityMinDelta: 4 });
        assert.equal(b.inspect('CONFIG.StabilityMinDelta'), 4);
        p = b.step(sample);
        assert.equal(p.extinction_interrupted_at_step, delta > 4 ? 0 : null);
        assert.equal(p.stability, delta > 4 ? 0 : 18);
        for (let i = 108; i < 120; i++) p = b.step(sample);
        assert.equal(p.extinction_step, delta > 4 ? 0 : 1);
        assert.deepEqual(targets(b), [true]);
    });
}

test('B5.4.5 — ΔT de 3 °C et corps sous le retour, pas d’arrêt à 40 s du palier 1', () => {
    const sample = { on: true, out: 72.6, inlet: 69.6, body: 53.6 };
    const b = thermalRun(sample);
    b.configure({ StabilityMinDelta: 4 });
    for (let i = 1; i <= 124; i++) {
        const p = b.step(sample);
        assert.equal(p.extinction_step, i < 120 ? 0 : 1);
        assert.equal(p.running, 1);
    }
    assert.deepEqual(targets(b), [true]);
});

for (const limit of [5.5, 5, 4]) {
    test('B5.4.5 — Plateau de 60 min à ΔT 4,9 °C, seuil ' + limit, () => {
        const sample = { on: true, out: 66, inlet: 61.1, body: 48.9 };
        const b = thermalRun(sample);
        b.configure({ StabilityMinDelta: limit });
        assert.equal(b.inspect('CONFIG.StabilityMinDelta'), limit);
        for (let i = 1; i <= 360; i++) {
            const p = b.step(sample);
            if (limit === 4) assert.equal(p.stability, 0);
            if (i === 359) assert.equal(p.extinction_step, limit === 4 ? 0 : 4);
        }
        assert.deepEqual(targets(b), limit === 4 ? [true] : [true, false]);
    });
}

// B5.4.6.3 — Distinguer le seuil brut, le maintien critique et l’urgence par delta.
test('B5.4.6.3 — Hystérésis à 85 °C, libération sans commande OFF', () => {
    const b = createBench();
    for (const [out, raw, active] of [
        [89.9, 0, 0], [90, 1, 1], [87, 0, 1], [85, 0, 1], [84.9, 0, 0]
    ]) {
        const p = b.step({ out, inlet: out - 2, body: 48, on: b.commands.length > 0 });
        assert.equal(p.critical_outlet_raw, raw);
        assert.equal(p.critical_outlet_active, active);
        assert.equal(p.emergency_active, active);
        assert.equal(p.emergency_delta, 0);
        if (raw) b.commands[0].reply();
    }
    assert.deepEqual(targets(b), [true]);
});

test('B5.4.6.3 — Critique seul, relais toujours OFF, tentative simulée sans seconde commande', () => {
    const b = createBench();
    for (let i = 0; i < 18; i++) b.step({ out: 60, inlet: 58, body: 48 });
    for (const expected of [0, 1, 1]) {
        const p = b.step(criticalSample);
        assert.ok(p.water_out < 75);
        assert.equal(p.critical_outlet_active, 1);
        assert.equal(b.inspect('isEmergency'), false);
        assert.equal(p.retry_simulated, expected);
        assert.deepEqual(targets(b), [true]);
        if (!expected) b.commands[0].reply();
    }
});

test('B5.4.6.3 — MQTT, rejet atomique de l’ancienne clé et plafond à 95 °C', () => {
    const b = createBench();
    b.configure({ CriticalWaterTemp: 92, EmergencyWaterTemp: 75 });
    assert.equal(b.inspect('CONFIG.CriticalWaterTemp'), 90);
    b.configure({ CriticalWaterTemp: 95 });
    assert.equal(b.inspect('CONFIG.CriticalWaterTemp'), 95);
    b.configure({ CriticalWaterTemp: 95.1 });
    assert.equal(b.inspect('CONFIG.CriticalWaterTemp'), 95);
});

for (const stage of [1, 2, 3, 4]) {
    test('B5.4.6.3 — Reprise de pente à 79,3 °C au palier ' + stage, () => {
        const b = thermalRun(hotOutlet);
        const entry = 120 + (stage - 1) * 60;
        for (let i = 0; i < entry; i++) b.step(hotOutlet);
        for (let i = 1; i <= 17; i++) {
            const p = b.step({ ...hotOutlet, body: hotOutlet.body + 0.9 * i / 17 });
            assert.equal(p.extinction_step, i < 17 ? stage : 0);
            if (i === 17) {
                assert.ok(p.body_slope > 0.30);
                assert.equal(p.extinction_interrupted_at_step, stage);
                assert.equal(p.stability, 0);
            }
        }
        assert.deepEqual(targets(b), [true]);
        assert.equal(b.inspect('isExtinguished'), false);
    });
}

// B5.5.1 — Arrêt manuel pendant l’observation ou une minute après l’entrée au palier.
const manualStop = { isRunning: false };
const steadyWater = { on: true, out: 66, inlet: 63, body: 48 };

function extinctionInProgress(stage) {
    const b = thermalRun(steadyWater);
    const cycles = stage === 0 ? 36 : 120 + (stage - 1) * 60 + 6;
    for (let i = 0; i < cycles; i++) b.step(steadyWater);
    assert.equal(b.inspect('extinctionStep'), stage);
    assert.equal(b.stepComponent.writes.at(-1), stage);
    assert.ok(b.inspect('stabilityCounterMs > 0 && baseDeltaForStability > 0'));
    if (stage > 0) assert.equal(b.inspect('extinctionTimerMs'), 60000);
    return b;
}

for (const stage of [0, 1, 2, 3, 4]) {
    const label = stage === 0 ? 'l’observation' : 'le palier ' + stage;
    test('B5.5.1 — Arrêt MQTT et reprise pendant ' + label, () => {
        const b = extinctionInProgress(stage);
        const writes = b.stepComponent.writes;
        const before = writes.length;
        b.send(manualStop);

        // Vérifier avant toute réponse RPC et avant le cycle de télémétrie suivant.
        assert.deepEqual(targets(b), [true, false]);
        assert.deepEqual(writes.slice(before), [0]);
        assert.equal(b.inspect('isRunning'), false);
        assert.equal(b.inspect('isExtinguished'), true);
        for (const key of ['extinctionStep', 'extinctionTimerMs', 'stabilityCounterMs',
            'currentStabMin', 'baseDeltaForStability']) assert.equal(b.inspect(key), 0, key);

        b.send(manualStop);
        b.commands[1].reply();
        const stopped = b.step({ ...steadyWater, on: false });
        assert.equal(stopped.running, 0);
        assert.equal(stopped.extinction_step, 0);
        assert.equal(stopped.stability, 0);
        assert.deepEqual(writes.slice(before), [0]);
        assert.deepEqual(targets(b), [true, false]);

        b.send(start);
        b.commands[2].reply();
        const resumed = b.step(steadyWater);
        assert.equal(resumed.running, 1);
        assert.equal(resumed.extinction_step, 0);
        assert.equal(b.inspect('isExtinguished'), false);
        assert.ok(writes.slice(before).every(value => value === 0));
        assert.deepEqual(targets(b), [true, false, true]);
    });
}

test('B5.5.1 — number:200 indisponible, synchronisation dès le prochain cycle disponible', () => {
    const b = extinctionInProgress(3);
    const component = b.stepComponent;
    const before = component.writes.length;
    component.available = false;
    b.send(manualStop);
    assert.deepEqual(targets(b), [true, false]);
    assert.equal(b.inspect('extinctionStep'), 0);
    b.commands[1].reply();
    const stopped = { ...steadyWater, on: false };
    assert.equal(b.step(stopped).extinction_step, 0);
    assert.equal(component.writes.length, before);
    component.available = true;
    b.step(stopped);
    b.step(stopped);
    assert.deepEqual(component.writes.slice(before), [0]);
    assert.deepEqual(targets(b), [true, false]);
});

for (const [cause, activate] of [
    ['isManualEmergency', b => b.send(emergency)],
    ['criticalOutletActive', b => b.step(criticalOutlet)],
    ['acquisitionFault', b => b.step({ ...steadyWater, inlet: null })],
    ['isEmergency', b => {
        for (let i = 1; i <= 18; i++)
            b.step({ on: true, out: 72, inlet: 57, body: 48 + i * 0.1 });
    }]
]) {
    test('B5.5.1 — Refus de l’arrêt MQTT pour ' + cause, () => {
        const b = extinctionInProgress(2);
        activate(b);
        assert.equal(b.inspect(cause), true);
        const before = b.stepComponent.writes.length;
        b.send(manualStop);
        assert.equal(b.inspect('isRunning'), true);
        assert.equal(b.inspect('isExtinguished'), false);
        assert.equal(b.stepComponent.writes.length, before);
        assert.deepEqual(targets(b), [true]);
    });
}

// B5.6.2 — Contrat MQTT indépendant de l’ordre des propriétés JSON.
const monitoringKeys = [
    'packet_id', 'script_version', 'acquisition_status', 'acquisition_fault', 'thermal_window_ready',
    'water_out_raw', 'water_in_raw', 'body_temp_raw', 'water_out', 'water_in', 'body_temp', 'delta',
    'water_out_slope', 'water_in_slope', 'water_common_slope', 'body_slope', 'delta_slope',
    'running', 'restart_candidate', 'delta_heat_candidate', 'stability', 'extinction_step',
    'extinction_locked', 'extinction_interrupted_at_step', 'critical_outlet_raw', 'critical_outlet_active',
    'priority_circulation_requested', 'priority_relay_case', 'emergency_active', 'manualEmergency',
    'manual_emergency_diag', 'thermal_emergency_diag', 'emergency_delta', 'delta_threshold_reached',
    'relay', 'relay_valid', 'relay_source', 'relay_errors', 'relay_device_error', 'relay_read_status',
    'relay_mismatch', 'relay_command_pending_ms', 'relay_command_overdue', 'relay_overdue_observation',
    'relay_overdue_count', 'relay_overdue_span_ms', 'relay_power_w', 'power_diag', 'power_fault_active',
    'power_fault_latched', 'power_fault_revision', 'power_storage_valid', 'device_fault_latched',
    'device_fault_revision', 'device_storage_valid', 'retry_simulated', 'retry_storage_valid',
    'retry_device_error_seen', 'manual_session', 'manual_override_revision', 'manual_override_remaining_s',
    'secondary_on', 'secondary_valid', 'secondary_fail_count', 'message'
].sort();

function checkMonitoring(p, status, raw, locked) {
    assert.equal(p.acquisition_status, status);
    assert.deepEqual(Object.keys(p).sort(), monitoringKeys);
    assert.equal(p.body_temp_raw, raw);
    assert.equal(p.extinction_locked, locked);
}

test('B5.6.2 — 65 clés, corps brut distinct du lissage dès la deuxième mesure', () => {
    const b = createBench();
    assert.equal(new Set(monitoringKeys).size, 65);
    checkMonitoring(b.step({ body: 50 }), 'OK', 50, 0);
    const p = b.step({ body: 53.625 });
    checkMonitoring(p, 'OK', 53.625, 0);
    assert.equal(p.body_temp, 51.8125);
    assert.equal(p.thermal_window_ready, 0);
});

for (const [label, sample, status, raw] of [
    ['départ absent', { out: null, body: 53.625 }, 'TEMP_INVALID', 53.625],
    ['retour absent et corps à zéro', { inlet: null, body: 0 }, 'TEMP_INVALID', 0],
    ['corps absent', { body: null }, 'TEMP_INVALID', null],
    ['corps invalide', { body: '53.625' }, 'TEMP_INVALID', null],
    ['lecture RPC en échec', lost, 'RPC_ERROR', null]
]) {
    test('B5.6.2 — Verrou conservé et mesure qualifiée, ' + label, () => {
        const b = thermalRun(steadyWater);
        b.send(manualStop);
        b.commands[1].reply();
        const p = b.step(sample);
        checkMonitoring(p, status, raw, 1);
        assert.equal(p.body_temp, null);
        assert.equal(p.acquisition_fault, 1);
    });
}

test('B5.6.2 — Verrou visible après arrêt manuel et levé à la reprise MQTT', () => {
    const b = extinctionInProgress(3);
    checkMonitoring(b.step(steadyWater), 'OK', 48, 0);
    b.send(manualStop);
    b.commands[1].reply();
    checkMonitoring(b.step({ ...steadyWater, on: false }), 'OK', 48, 1);
    b.send(start);
    b.commands[2].reply();
    checkMonitoring(b.step(steadyWater), 'OK', 48, 0);
});

test('B5.6.2 — Verrou publié dès la décision OFF en fin de palier 4', () => {
    const b = extinctionInProgress(4);
    // Une minute déjà écoulée, il reste 54 cycles avant la fin du palier.
    for (let i = 1; i < 54; i++) checkMonitoring(b.step(steadyWater), 'OK', 48, 0);
    const p = b.step(steadyWater);
    checkMonitoring(p, 'OK', 48, 1);
    assert.equal(p.running, 0);
    assert.equal(p.extinction_step, 0);
    assert.deepEqual(targets(b), [true, false]);
});

// B5.7.3.1 — Seuil par défaut et confirmation après 20 s de lectures exploitables.
for (const [on, power, diag, fault] of [
    [true, 4.9, 'NO_POWER', true],
    [true, 5, 'NO_POWER', true],
    [true, 5.1, 'POWER_DETECTED', false],
    [false, 4.9, 'OFF', false],
    [false, 5, 'OFF', false],
    [false, 5.1, 'UNEXPECTED_POWER', true]
]) {
    test('B5.7.3.1 — Relais ' + (on ? 'ON' : 'OFF') + ' à ' + power + ' W', () => {
        const b = createBench();
        assert.equal(b.inspect('CONFIG.PowerDetectionThresholdW'), 5);
        for (const elapsed of [0, 10, 20]) {
            const p = b.step({ on, power });
            const expected = fault && elapsed === 20 ? diag : null;
            assert.equal(p.power_diag, diag);
            assert.equal(p.power_fault_active, expected);
            assert.equal(p.power_fault_latched, expected);
        }
    });
}

for (const [label, on, powers, diagnostics] of [
    ['Démarrage du 18 décembre', true, [2.8, 45, 45], ['NO_POWER', 'POWER_DETECTED', 'POWER_DETECTED']],
    ['Retour isolé après arrêt du 23 décembre', false, [0, 45.3, 0, 0], ['OFF', 'UNEXPECTED_POWER', 'OFF', 'OFF']]
]) {
    test('B5.7.3.1 — ' + label + ' sans mémorisation', () => {
        const b = createBench();
        powers.forEach((power, i) => {
            const p = b.step({ on, power });
            assert.equal(p.power_diag, diagnostics[i]);
            assert.equal(p.power_fault_active, null);
            assert.equal(p.power_fault_latched, null);
        });
    });
}

// B5.7.4.3 — Le signal d’urgence est réservé au composant virtuel.
function checkExposedStep(b, expected) {
    assert.equal(b.stepComponent.writes.at(-1), expected);
    assert.equal(b.inspect('extinctionStep'), 0);
}

for (const stage of [1, 2, 3, 4]) {
    test('B5.7.4.3 — Urgence MQTT au palier ' + stage + ' puis libération immédiate', () => {
        const b = extinctionInProgress(stage);
        b.send({ isEmergency: true });
        checkExposedStep(b, -1);
        b.send({ isEmergency: false });
        checkExposedStep(b, 0);
    });
}

test('B5.7.4.3 — La fin de l’urgence manuelle respecte l’hystérésis critique', () => {
    const b = createBench();
    b.step(steadyWater);
    b.send({ isEmergency: true });
    const start = b.stepComponent.writes.length;
    b.step({ ...steadyWater, out: 90, inlet: 88 });
    b.send({ isEmergency: false });
    checkExposedStep(b, -1);
    b.step({ ...steadyWater, out: 85, inlet: 83 });
    checkExposedStep(b, -1);
    assert.ok(b.stepComponent.writes.slice(start).every(value => value === -1));
    b.step({ ...steadyWater, out: 84.9, inlet: 83 });
    checkExposedStep(b, 0);
});

for (const [cause, sample] of [['RPC', { rpcError: 1 }], ['sonde', { ...steadyWater, body: null }]]) {
    test('B5.7.4.3 — Défaut ' + cause + ' maintenu jusqu’à la 18e lecture valide', () => {
        const b = createBench();
        b.step(steadyWater);
        checkExposedStep(b, 0);
        b.step(sample);
        checkExposedStep(b, -1);
        for (let i = 1; i <= 18; i++) {
            const p = b.step(steadyWater);
            assert.equal(p.emergency_active, i < 18 ? 1 : 0);
            assert.equal(p.extinction_step, 0);
            checkExposedStep(b, i < 18 ? -1 : 0);
        }
    });
}

test('B5.7.4.3 — Urgence par delta qualifiée puis retour à zéro', () => {
    const b = createBench();
    for (let i = 0; i < 18; i++) {
        const p = b.step({ on: true, out: 74, inlet: 60, body: 45 + i * 0.1 });
        assert.equal(p.emergency_delta, i === 17 ? 1 : 0);
        checkExposedStep(b, i === 17 ? -1 : 0);
    }
    for (let i = 0; i < 18; i++) b.step(steadyWater);
    checkExposedStep(b, 0);
});

test('B5.7.4.3 — Composant absent au départ critique puis disponible pendant l’urgence', () => {
    const b = createBench();
    b.step(steadyWater);
    b.stepComponent.available = false;
    b.step({ ...steadyWater, out: 90 });
    assert.equal(b.stepComponent.writes.at(-1), 0);
    b.stepComponent.available = true;
    b.step({ ...steadyWater, out: 88 });
    checkExposedStep(b, -1);
});

test('B5.7.4.3 — Un défaut électrique seul, actif ou mémorisé, ne demande pas -1', () => {
    const b = createBench();
    for (let i = 0; i < 6; i++) {
        const p = b.step({ ...steadyWater, power: i < 3 ? 0 : 45.1 });
        if (i === 2) assert.equal(p.power_fault_active, 'NO_POWER');
        if (i === 5) assert.equal(p.power_fault_active, null);
        if (i >= 2) assert.equal(p.power_fault_latched, 'NO_POWER');
        checkExposedStep(b, 0);
    }
});
