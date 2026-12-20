# Suivi de travail du primaire

## Point de reprise du 20 décembre 2026

Le [primaire B5.3.5.3.10.5.4.6.18](https://github.com/nephilim667/Stove-Regulation/blob/fed5db168cab948e6d05089a2900a3fdc02d07b8/src/Primary.js) est la référence de cette revue. Les [110 tests du banc](https://github.com/nephilim667/Stove-Regulation/tree/ef414c20df458f969853f49c01395dfb75690d3d/simulator) ont réussi dans [GitHub Actions](https://github.com/nephilim667/Stove-Regulation/actions/runs/50680813848). La .19 reste une proposition. Les PDF et diagrammes 0.1.13 restent des références historiques.

**Priorité immédiate** — traiter le départ critique à faible ΔT. Conserver les diagnostics RPC existants et différer tout nouveau champ jusqu’à ce qu’un scénario en démontre le besoin.

## Ce que permettent les diagnostics RPC

| Itérations | Question | Interprétation |
| --- | --- | --- |
| .9 à .11.1 | La lecture est-elle exploitable ? | `getRelayReadStatus()` distingue `CURRENT`, `WAIT_READ` et `UNKNOWN`. Une perte de lecture conserve le défaut Shelly connu. Seule une lecture actuelle sans erreur peut le lever. |
| .12 | À quelle commande appartient la réponse ? | La séquence identifie la commande. Une nouvelle commande réinitialise son erreur. |
| .13 à .14.1 | Depuis combien de temps attend-on ? | Le message publié indique la durée depuis l’envoi selon l’horloge de fonctionnement. À partir de 30 000 ms inclus, il signale le dépassement. |
| .15.1 | Que montre la sortie après le seuil ? | `relay_overdue_observation` distingue `WAIT_READ`, `UNKNOWN`, `DEVICE_ERROR`, `MATCH` et `MISMATCH`. Hors dépassement, la valeur est `null`. |
| .16 et .17 | Cette observation se répète-t-elle ? | `relay_overdue_count` vaut zéro en l’absence de série exploitable après dépassement. `relay_overdue_span_ms` mesure le temps entre première et dernière réponse de la série, zéro pour une seule lecture. Hors dépassement, les deux champs valent `null`. |
| .18 | La série reste-t-elle continue ? | Même sortie, cycles consécutifs et intervalle entre réponses compris entre zéro et deux périodes de contrôle incluses, soit 20 s maximum par défaut. Après une rupture, la prochaine observation exploitable démarre à 1. |

Un dépassement laisse la commande en attente. Un acquittement tardif reste recevable. Le seuil ne déclenche ni événement autonome ni réémission. Une sortie conforme à la cible ne prouve ni l’acquittement RPC ni la circulation de l’eau.

**Cas à conserver pour la .21** — dans une simulation sans acquittement, la sortie est ON à 0 W. À 60 s, on observe `MATCH`, quatre lectures sur 30 s et `NO_POWER`. Pendant l’attente, le diagnostic de puissance ne confirme pas le défaut actif. Toute décision de reprise devra tenir compte de cette distinction.

## .19 proposée — démarrage sur départ brut critique

Sur le chemin où les températures sont valides, réutiliser `criticalOutletActive` et son hystérésis. Si la régulation est arrêtée et que le cycle courant confirme `REGULATION_OFF_RELAY_OFF`, demander la marche via `updateRelay()` après le traitement de l’urgence manuelle. Conserver la reprise logique quand la sortie est déjà ON. Aucun seuil supplémentaire ni nouvelle tentative automatique.

### Matrice de simulation

Chaque ligne démarre sur une instance neuve, corps à 47 °C. Le banc répète 18 lectures identiques espacées de 10 s sans acquitter les commandes. « 1 ON » signifie une demande au premier cycle et aucune répétition pendant l’essai.

| Départ / retour (°C) | État lu | .18 | Candidat local .19 |
| --- | --- | --- | --- |
| 96 / 94 | OFF | Aucune commande | 1 ON |
| 95 / 93 | OFF | Aucune commande | 1 ON |
| 94,9 / 92,9 | OFF | Aucune commande | Aucune commande |
| 96 / 81 | OFF | 1 ON | 1 ON |
| 96 / 94 | ON à 42 W ou 0 W | Reprise logique seule | Reprise logique seule |
| 96 / 94 | OFF avec `overtemp` | Aucune commande | Aucune commande |
| 96 / 94 | `switch:0` absent | Aucune commande | Aucune commande |
| 96 / 81 | `switch:0` absent | 1 ON | 1 ON |
| 96 / retour invalide | OFF | Aucune commande | Aucune commande |

**Point ouvert pour la .20** — à ΔT élevé, un autre chemin de démarrage émet ON malgré `UNKNOWN`. La condition ajoutée en .19 ne couvre que la nouvelle demande prioritaire. Examiner ce comportement avec l’urgence MQTT avant la première lecture et décider explicitement de la conduite à tenir en l’absence de mesure du relais.

### Reproduire le cas principal depuis la racine

```sh
node --test simulator/primary.test.cjs
node simulator/observations.cjs
node <<'NODE'
const { createBench } = require('./simulator/primary.cjs')
const b = createBench()
for (let cycle = 1; cycle <= 18; cycle++) {
    const p = b.step({ out: 96, inlet: 94, body: 47, on: false })
    console.log(cycle, p.critical_outlet_active, p.running, b.commands.map(c => c.on))
}
NODE
```

Le [banc logiciel](../simulator/README.md) mesure les commandes émises. Il ne valide ni le débit hydraulique ni les protections de l’installation.

## Ordre de travail

1. **.19** — revoir le diff du [primaire](../src/Primary.js) après le push, rejouer la matrice sur le SHA reçu et intégrer les cas validés aux tests de non-régression.
2. **.20** — arbitrer les demandes manuelles et automatiques quand la lecture est absente ou ancienne. Distinguer ces cas d’un défaut matériel connu.
3. **.21** — traiter les commandes sans réponse en confrontant la cible, la sortie observée et la puissance. Vérifier les inhibitions avant toute décision de reprise.
4. **.22** — croiser démarrage, urgence, défauts et réponses tardives. Vérifier l’absence de commandes en double.

Après ces validations, confronter les décisions aux traces thermiques, puis revoir les champs MQTT réellement utilisés. Le compactage Python et la génération de `dist/` restent séparés de cette série.
