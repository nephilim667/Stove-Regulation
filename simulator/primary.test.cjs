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
