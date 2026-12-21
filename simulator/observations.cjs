'use strict';

const { createBench } = require('./primary.cjs');

// Commande ON sans réponse après départ critique. Aucune sortie physique simulée.
for (const sample of [{ on: true, power: 42 }, { on: true, power: 0 }, { on: false, power: 0 }, { relay: null }]) {
    const b = createBench();
    const hot = { out: 96, inlet: 94, body: 47 };
    b.step({ ...hot, relay: null });
    let p;
    for (let i = 1; i <= 6; i++) p = b.step({ ...hot, ...sample });
    console.log('Après 60 s sans acquittement', sample, {
        observation: p.relay_overdue_observation,
        lectures: p.relay_overdue_count,
        dureeMs: p.relay_overdue_span_ms,
        puissance: p.power_diag,
        defautActif: p.power_fault_active,
        tentativeSimulee: p.retry_simulated,
        commandes: b.commands.map(c => c.on)
    });
}

// .22 — même demande critique, retour OFF sans erreur après redémarrage.
function snapshot(p) {
    return {
        session: p.manual_session,
        tentative: p.retry_simulated,
        erreurVue: p.retry_device_error_seen,
        defaut: p.power_fault_latched
    };
}

const critical = { out: 96, inlet: 94, body: 47, on: false, power: 0 };
for (const [label, sample] of [
    ['OFF persistant', critical],
    ['Erreur Shelly disparue à la reprise', { ...critical, errors: ['overtemp'] }],
    ['NO_POWER mémorisé', { ...critical, on: true }]
]) {
    const b = createBench();
    b.step(critical);
    b.commands[0].reply();
    let before;
    for (let i = 0; i < 3; i++) before = b.step(sample);
    for (const reboot of [false, true]) {
        const next = b.restart({ reboot });
        const first = next.step(critical);
        next.commands[0]?.reply();
        const second = next.step(critical);
        console.log(reboot ? 'Redémarrage du module' : 'Relance du script', label, {
            avant: snapshot(before),
            premiereLecture: snapshot(first),
            secondeLecture: snapshot(second),
            commandesApresReprise: next.commands.map(c => c.on)
        });
    }
}
