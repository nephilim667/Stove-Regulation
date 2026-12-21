# Banc de simulation du primaire

Le banc exécute [src/Primary.js](../src/Primary.js) directement depuis le dépôt dans un contexte Node.js neuf par scénario. Le fichier testé reste intact. Utiliser Node.js 24 et lancer depuis la racine du dépôt, sans installation de paquets.

```sh
node --test simulator/primary.test.cjs
node simulator/observations.cjs
```

La première commande vérifie les assertions et renvoie un code non nul si une assertion échoue. La seconde compare d’abord quatre observations à 60 s sans acquittement RPC après un départ critique. Elle affiche la sortie ON à 42 W et à 0 W, la sortie OFF à 0 W et le relais absent. Elle rejoue ensuite trois situations critiques dans chacun des deux modes de redémarrage. Ces observations restent exploratoires.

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

## Reproduire un redémarrage (.22)

```js
const b = createBench();
const hot = { out: 96, inlet: 94, body: 47, on: false, power: 0 };
b.step(hot);
const script = b.restart();
const moduleRestart = b.restart({ reboot: true });
script.step(hot);
moduleRestart.step(hot);
```

Les deux branches partent du même instant et reçoivent chacune une copie indépendante de `Script.storage`. La relance du script conserve le temps de fonctionnement du module. Le redémarrage du module le remet à zéro. L’heure civile reste identique, sans délai de démarrage. Chaque branche recharge le primaire dans un contexte neuf. Une réponse RPC adressée à l’ancien contexte reste isolée. Fournir explicitement la première lecture de la nouvelle session.

### Observations sur le primaire .22.2

Dans [observations.cjs](./observations.cjs), la demande critique persiste. Après la reprise, le banc indique OFF sans erreur, acquitte la nouvelle commande ON puis indique encore OFF. Les deux modes donnent les mêmes résultats.

- Une tentative déjà consommée reste mémorisée dès la première lecture, sans nouvelle écriture. Après la reprise, la période de stabilité doit être observée intégralement pour réarmer la tentative.
- Si une erreur Shelly était présente avant la reprise, le code reste dans `device_fault_latched` et `retry_device_error_seen` reste à 1. La tentative simulée reste inhibée même si la lecture courante ne signale plus d’erreur.
- Si `NO_POWER` était mémorisé, il reste présent et inhibe la tentative simulée.

Dans ces trois cas, le banc enregistre une seule commande ON après la reprise, celle du départ critique. La tentative simulée ne produit aucun appel supplémentaire.

Les tests vérifient les deux écritures de `retryUsed` par cycle complet (consommation puis réarmement). Une valeur invalide ou une écriture non confirmée force `retry_storage_valid` à zéro et bloque la simulation pour la session. Une clé absente est interprétée comme une première initialisation, y compris si elle a été perdue.

### Acquittement du défaut Shelly

Le banc envoie `ackDeviceFault` avec la session courante (`manual_session`) et la révision du défaut matériel (`device_fault_revision`). Après une lecture valide sans erreur, le primaire vérifie l’écriture avant d’effacer le défaut en mémoire. La révision reste enregistrée. Si une erreur réapparaît après une lecture sans erreur, sa nouvelle révision rend caduc un acquittement préparé pour l’occurrence précédente.

Les tests vérifient les deux ordres d’acquittement des défauts électrique et matériel. Acquitter le défaut matériel ne réarme pas une tentative déjà consommée. Si `device_storage_valid` vaut zéro, le primaire refuse l’acquittement et inhibe la tentative simulée.

## Limites

Seul le primaire est exécuté. Le secondaire, les timers différés, le réseau, les sorties physiques et les écritures interrompues par une coupure ne sont pas simulés. La copie du stockage suppose les écritures terminées. Le banc ne reproduit ni les limites de mémoire du Shelly ni la dynamique hydraulique. Exécuter uniquement du code de confiance.

Depuis la .18, le dépassement de 30 secondes est publié à la prochaine télémétrie. Il ne clôt pas la transaction et ne déclenche aucune réémission. En l’absence de nouvelle publication, aucun événement autonome ne signale le franchissement du seuil. Le [suivi du primaire](../Documentations/Suivi_Primary.md) détaille la continuité des lectures et fournit un essai reproductible du départ critique à faible ΔT.
