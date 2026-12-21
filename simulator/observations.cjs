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
