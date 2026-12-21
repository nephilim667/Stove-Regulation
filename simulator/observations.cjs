'use strict';

const { createBench } = require('./primary.cjs');

// Mesures exploratoires sans verdict. Les décisions attendues restent à définir.
const early = createBench();
early.send({ isEmergency: true });
console.log('Urgence MQTT avant première réponse, commandes ON/OFF', early.commands.map(c => c.on));

for (const inlet of [94, 81]) {
    const b = createBench();
    const p = b.step({ out: 96, inlet, body: 47, relay: null });
    console.log('Premier cycle à 96 °C sans switch:0', {
        delta: 96 - inlet,
        relais: p.priority_relay_case,
        commandes: b.commands.map(c => c.on)
    });
}
