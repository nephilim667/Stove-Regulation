# Banc de simulation du primaire

[Guide du banc](../Documentations/Simulator/Simulator_Architecture_et_flux_v0.1.0_FR.pdf) · [Suivi des essais](../Documentations/Simulator/Suivi_Simulator.md)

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

## B5.4.1 à B5.4.3 — Extinction du primaire

Pour exécuter les tests thermiques B5.4 depuis la racine du dépôt, lancer la commande suivante.

```sh
node --test --test-name-pattern='B5[.]4[.]' simulator/primary.test.cjs
```

Le banc démarre le primaire, confirme la commande ON et complète la fenêtre de 18 mesures au premier cycle du scénario. Chaque cycle dure 10 s. Les profils synthétiques reprennent des points de fonctionnement observés le 17 décembre. Ils isolent chaque condition sans importer de CSV.

| Cas | Départ / retour / corps (°C) | Décision attendue |
| --- | --- | --- |
| B5.4.1 | 75 / 72,9 / 54,7 | Après 20 min de stagnation et quatre paliers de 10 min, commande OFF et verrou d’extinction. |
| B5.4.1 | 79,3 / 77,2 / 54,7 | Le primaire demande OFF au terme des quatre paliers, sur un plateau constant ou si ce point arrive seulement au dernier cycle du scénario à 75 °C. |
| B5.4.1 | 90 / 87,9 / 54,7 | Le départ brut critique interdit la progression pendant une heure. Au dernier cycle du scénario à 79,3 °C, il annule également l’arrêt. |
| B5.4.2 | 63,4 / 60 / 48,4 | À ΔT constant de 3,4 °C, le palier 1 reste accessible avec un seuil de 5,5 ou 4 °C. |
| B5.4.3 | 65,5 / 61 / 47,8 | À ΔT constant de 4,5 °C, le palier 1 est accessible à 5,5 °C et la stagnation reste à zéro à 4 °C. |

Dans les deux derniers cas, avec le seuil historique de 5,5 °C configuré par MQTT dans le simulateur, le banc maintient le palier 1 pendant 16 ou 27 cycles avant de faire monter le corps de 0,9 °C en 170 s. La pente dépasse alors 0,30 °C/min et interrompt le palier sans commande OFF. Depuis B5.7.1, les deux essais comparatifs vérifient directement le seuil par défaut de 4 °C au démarrage du primaire.

Le palier 1 décrit une tendance thermique. Il ne prouve pas l’absence de flammes. Une valeur ponctuelle de ΔT ne permet pas de déduire la durée de stagnation sur une flambée réelle.

## B5.4.4 — Rallumage après circulation manuelle

Six tests distinguent la lecture du relais, la marche logique et le verrou d’extinction. Le banc initialise le verrou indépendamment du relais. Une séquence externe OFF → ON → OFF laisse la régulation inactive et conserve le verrou. Elle ne simule aucune commande de dérogation MQTT.

Les cinq autres tests imposent un départ à 41,3 °C et un retour à 33,1 °C. Une rampe de 18 mesures reconstruit la moyenne et la pente du corps. Seule la première ligne reprend le point du 18 décembre à 06 h 54 min 27 s. Les autres profils servent de témoins.

| Corps moyen | Pente (°C/min) | Gain corps − retour | Avec verrou | Sans verrou |
| --- | --- | --- | --- | --- |
| 33,4 °C | 1,0 | +0,3 °C | OFF puis reprise MQTT | OFF puis reprise MQTT |
| 39,0 °C | 0,4 | +5,9 °C | OFF avec `restart_candidate = 1` | Demande ON |
| 34,3 °C | 1,0 | +1,2 °C | Demande ON par chauffe rapide | Non testé |

Le message historique sur le verrou ne suffit donc pas à expliquer le maintien OFF. Le démarrage rapide exige un gain strictement supérieur à 1 °C avec les réglages par défaut. Le champ `restart_candidate` est une observation et ne commande pas le relais.

Pour les futures captures HA, conserver séparément `relay` et `running`. Les mesures `water_out_raw` et `water_in_raw` permettent de recalculer les moyennes d’eau. La .22.3 publie uniquement la moyenne du corps dans `body_temp`. Une reproduction exacte de la pente du corps nécessite aussi sa mesure brute synchronisée.

## B5.4.5 — Seuil de stagnation et réglage en cours de chauffe

`b.configure({ StabilityMinDelta: 4 })` transmet la configuration au gestionnaire MQTT local de `shelly/stove/config/set`. Le banc ne contacte aucun courtier. Pour lancer les six scénarios, utiliser `node --test --test-name-pattern='B5[.]4[.]5' simulator/primary.test.cjs`.

| Profil synthétique | Résultat attendu |
| --- | --- |
| Après 17 min 50 s, seuil abaissé de 5 à 4,5 puis 4 °C entre deux lectures | À ΔT 4,2 °C, le cycle suivant annule l’observation. À 4 °C exactement, les 20 min se terminent sans remise à zéro. |
| Départ 72,6 °C, retour 69,6 °C et corps 53,6 °C | Le primaire reste en marche 40 s après l’entrée au palier 1. Le profil reprend le point de l’arrêt historique du 18 décembre à 23 h 03 min 15 s. |
| ΔT de 4,9 °C maintenu pendant 60 min | Les seuils de 5 et 5,5 °C autorisent la séquence complète jusqu’à OFF. À 4 °C, la stagnation reste nulle. |

Ces tests vérifient le comportement de la .22.3. Le seuil de stagnation conditionne l’entrée en observation. Il est distinct de l’ancien réglage `StdDeactivationDelta`. Les plateaux imposés ne reproduisent pas une flambée complète et ne déterminent pas le seuil à déployer.

## B5.4.6.3 — Départ critique et reprise pendant les paliers

Le départ brut active le mode critique dès 90 °C par défaut. Après activation, 85 °C maintient le mode et 84,9 °C le libère sans demande OFF. Le plafond de configuration est de 95 °C. L’ancien seuil sur la moyenne à 75 °C a été retiré.

- Le banc injecte une montée du corps de 0,9 °C en 170 s, à départ et retour constants, dans chacun des quatre paliers. Il vérifie le palier interrompu, la remise à zéro du compteur et l’absence de commande OFF.
- Après 18 mesures à 60 °C, un départ brut à 96 °C avec un ΔT de 2 °C suffit à demander ON. Si le relais reste OFF après acquittement de la commande, la tentative simulée est mémorisée sans appel RPC supplémentaire.
- Retirer `EmergencyWaterTemp` des lots MQTT avant migration. Sa présence provoque le rejet du lot entier. Pour la télémétrie, distinguer `critical_outlet_raw` (seuil brut), `critical_outlet_active` (avec hystérésis) et `emergency_delta` (urgence par ΔT). Les champs `emergency_temp` et `water_temp_threshold_exceeded` ont disparu.

La pente est imposée par le test. La réponse physique de la V3V et du ballon à chaque palier reste à mesurer.

## B5.5.1 — Arrêt manuel MQTT et palier du primaire

Pour isoler ces dix scénarios, lancer `node --test --test-name-pattern='B5[.]5[.]1' simulator/primary.test.cjs` depuis la racine.

- Après six minutes d’observation ou une minute dans chacun des quatre paliers, le banc envoie `{"isRunning":false}`. Avant la réponse RPC, il vérifie la commande OFF unique, le verrou, la remise à zéro des compteurs et l’écriture de zéro dans `number:200`. Une demande répétée reste sans effet. La reprise MQTT ne restaure aucun ancien palier.
- Si le composant est indisponible, le palier interne et la télémétrie du cycle suivant valent déjà zéro. La prochaine synchronisation avec un composant disponible écrit zéro une seule fois.
- Une urgence manuelle, un départ critique, un défaut d’acquisition ou une urgence par ΔT font chacun refuser la demande OFF.

`b.stepComponent.writes` recense les appels simulés à `setValue`. Avec `b.stepComponent.available = false`, la recherche du composant renvoie `null`. La simulation ne confirme ni l’écriture sur le Shelly ni la lecture par la V3V.

## B5.6.2 — Contrat de télémétrie du primaire

Lancer `node --test --test-name-pattern='B5[.]6[.]2' simulator/primary.test.cjs` pour les huit scénarios. Le banc compare les noms des 65 propriétés du JSON, sans imposer leur ordre, pour les statuts `OK`, `TEMP_INVALID` et `RPC_ERROR`.

- `body_temp_raw` conserve la dernière mesure du cycle en °C avant lissage. Si une sonde d’eau manque, une mesure valide du corps reste disponible, y compris à 0 °C. Une mesure du corps absente ou invalide et un échec RPC donnent `null`.
- `extinction_locked` vaut 1 lorsque le verrou est actif, y compris pendant une acquisition dégradée. Le banc vérifie sa pose à l’arrêt manuel ou en fin de palier 4 et sa levée lors de la reprise MQTT. Le verrou indique une décision logique du primaire, indépendamment de la confirmation du relais.

## B5.7.3.1 — Diagnostic électrique du primaire

Le seuil par défaut est de 5 W. Les six essais à 4,9, 5 et 5,1 W couvrent les deux états du relais. À 5 W exactement, le primaire considère la puissance comme non détectée. Une incohérence présente à 0, 10 et 20 s devient active et mémorisée à la troisième lecture.

Deux scénarios reprennent des valeurs de l’historique HA de décembre 2026 à la cadence simulée de 10 s. Le 18, la puissance passe de 2,8 à 45 W au démarrage. Le 23, une lecture isolée à 45,3 W s’intercale entre deux zéros après arrêt. Le banc vérifie que ces anomalies isolées ne sont pas mémorisées. Les horaires HA ne permettent pas de connaître les valeurs RPC entre deux publications. La puissance mesurée ne confirme pas le débit hydraulique.

## B5.7.4.3 — Signal d’urgence du primaire sur `number:200`

Le composant expose `-1` tant qu’au moins une urgence est active. Le palier interne et le champ MQTT `extinction_step` restent à zéro pendant l’urgence. Le champ `emergency_active` indique la demande prioritaire.

Le banc vérifie l’interruption de chacun des quatre paliers par MQTT, la libération immédiate et le maintien du signal si le départ reste critique. Il couvre aussi l’urgence par delta, la reconstruction des 18 mesures après défaut RPC ou sonde, la disponibilité tardive du composant et le cas d’un défaut électrique seul. Les assertions portent sur les écritures du primaire. La lecture par la V3V et l’ouverture physique restent à qualifier séparément.

## Limites

Seul le primaire est exécuté. Le secondaire, les timers différés, le réseau, les sorties physiques et les écritures interrompues par une coupure ne sont pas simulés. La copie du stockage suppose les écritures terminées. Le banc ne reproduit ni les limites de mémoire du Shelly ni la dynamique hydraulique. Exécuter uniquement du code de confiance.

Depuis la .18, le dépassement de 30 secondes est publié à la prochaine télémétrie. Il ne clôt pas la transaction et ne déclenche aucune réémission. En l’absence de nouvelle publication, aucun événement autonome ne signale le franchissement du seuil. Le [suivi du primaire](../Documentations/Primary/Suivi_Primary.md) détaille la continuité des lectures et fournit un essai reproductible du départ critique à faible ΔT.
