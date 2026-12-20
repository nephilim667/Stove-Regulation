'use strict';

const { createBench } = require('./primary.cjs');

// Mesures exploratoires sans verdict. Les décisions attendues restent à définir.
const early = createBench();
early.send({ isEmergency: true });
console.log('Urgence MQTT avant première réponse, commandes ON/OFF', early.commands.map(c => c.on));

for (const inlet of [94, 81]) {
    const b = createBench();
    const p = b.step({ out: 96, inlet, body: 47, on: false });
    console.log('Premier cycle à 96 °C', {
        delta: 96 - inlet,
        critique: p.critical_outlet_active,
        commandes: b.commands.map(c => c.on)
    });
}
