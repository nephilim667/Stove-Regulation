# Banc de simulation du primaire

Le banc exécute [src/Primary.js](../src/Primary.js) directement depuis le dépôt dans un contexte Node.js neuf par scénario. Le fichier testé reste intact. Utiliser Node.js 24 et lancer depuis la racine du dépôt, sans installation de paquets.

```sh
node --test simulator/primary.test.cjs
node simulator/observations.cjs
```

La première commande vérifie les assertions et renvoie un code non nul si une assertion échoue. La seconde affiche les deux cas encore en discussion, l’urgence MQTT avant la première réponse et le départ critique à faible ΔT. Le retour à 81 °C sert de comparaison au retour à 94 °C. Ces observations ne comptent pas comme tests réussis.

## Reproduire une transaction

Ajouter un scénario à [primary.test.cjs](./primary.test.cjs). Exemple indépendant des autres tests du fichier.

```js
test('Lecture pendant une commande sans réponse', () => {
    const b = createBench();
    b.step({ out: 50, inlet: 48, body: 47, on: false });
    b.send({ isRunning: true });
    const p = b.step({ on: true, power: 42 }, 30000);
    assert.equal(p.relay_command_overdue, 1);
    assert.equal(b.commands.length, 1);
    b.commands[0].reply(0);
    assert.equal(b.step({ on: true }).relay_command_pending_ms, null);
});
```

- Le script appelle sa boucle au chargement. Le premier `step()` répond à cette demande. Les suivants avancent de 10 000 ms par défaut et déclenchent un cycle. Le délai du banc est explicite et indépendant de la configuration du script.
- `begin(ms)` déclenche un cycle sans y répondre. `respond(sample, index)` traite la lecture en attente choisie, par défaut la plus ancienne. On peut inverser les réponses ou intercaler un acquittement.
- `advance(ms)` avance les horloges sans exécuter de timer. `shiftWallClock(ms)` ne modifie que l’heure civile.
- `send(data)` livre une commande MQTT. `commands` contient les appels Switch.Set. Une commande peut recevoir zéro, une ou plusieurs réponses via `reply(code)`. Une réponse ne change jamais automatiquement la mesure suivante.
- `monitoring` contient les messages de suivi décodés. Les tests privilégient ces messages et les commandes émises. `inspect()` évalue du code dans le contexte du primaire pour les contrôles internes ciblés.

## Limites

Seul le primaire est exécuté. Le secondaire, les timers différés, le réseau, les sorties physiques et la persistance au redémarrage ne sont pas simulés. Le stockage est propre à chaque instance. Le banc ne reproduit ni les limites de mémoire du Shelly ni la dynamique hydraulique. Exécuter uniquement du code de confiance.

En .18, le dépassement de 30 secondes est publié à la prochaine télémétrie. Il ne clôt pas la transaction et ne déclenche aucune réémission. En l’absence de nouvelle publication, aucun événement autonome ne signale le franchissement du seuil. Le [suivi du primaire](../Documentations/Suivi_Primary.md) détaille la continuité des lectures et fournit un essai reproductible du départ critique à faible ΔT.
