# Suivi de travail du primaire

## Point de reprise du 22 décembre 2026

Référence de simulation [B5.3.5.3.10.5.4.6.22.3](https://github.com/nephilim667/Stove-Regulation/blob/5f9555f03b4568824ea7384532ab4482da410e47/src/Primary.js) · [252 tests réussis dans GitHub Actions](https://github.com/nephilim667/Stove-Regulation/actions/runs/51087664140). La reprise reste simulée. La mise en production et la nouvelle interface de maintenance sont à venir.

**Édition 0.1.17** · [Architecture et flux](./Primary_Architecture_et_flux_v0.1.17_FR.pdf) · [Cahier mathématique](./Primary_Cahier_mathematique_v0.1.17_FR.pdf). À chaque évolution fonctionnelle documentée, mettre les deux PDF à jour avec les diagrammes et les références du code.

| Étape | Comportement vérifié sur le banc |
| --- | --- |
| [.19](https://github.com/nephilim667/Stove-Regulation/commit/354c96b4cd7c35b8c3bb9ee53830646f473cb0a2) | Départ brut critique et relais OFF, demande ON même à faible ΔT. Reprise logique si la sortie est déjà ON. |
| [.20](https://github.com/nephilim667/Stove-Regulation/commit/a24e6070668ef82b7ef8341458deaad90c13cfdb) | Avec températures valides et état de sortie absent, la branche critique autorise une demande ON à faible ΔT. Le défaut Shelly connu bloque la marche. L’urgence MQTT peut précéder la première lecture. |
| [.21.1](https://github.com/nephilim667/Stove-Regulation/commit/dc3e4fb721935c86a3245a206b9021c2dfa1ccd0) | Pendant l’attente RPC, une série exploitable après dépassement permet de confirmer un défaut électrique. Une rupture relance la temporisation. |
| [.21.2](https://github.com/nephilim667/Stove-Regulation/blob/3240e6db1c23e0a23e0966d6c05834f15a4d7e48/src/Primary.js#L485-L490) | Un seul `MATCH` qualifié après dépassement mémorise la conformité de la sortie pour cette commande. Après acquittement réussi et lecture actualisée contraire, le diagnostic devient `CHANGED`. Sans conformité préalable, il reste `MISMATCH`. |
| [.21.3](https://github.com/nephilim667/Stove-Regulation/commit/857d6db5a74097d6459b7c2492494203528a4ea8) | Réarmement automatique après retour stable. Le défaut mémorisé et les inhibitions restent indépendants. |
| [.22.1](https://github.com/nephilim667/Stove-Regulation/commit/cf763b0d9ad957ec4dfd82aeb9e8fdb3428eb4c1) | La tentative consommée reste mémorisée après redémarrage. La période de stabilité repart de zéro. |
| [.22.2](https://github.com/nephilim667/Stove-Regulation/commit/a6bb8e5ae18970a9e3843b06e3fc89bfe274a3eb) | Le défaut Shelly possède sa propre mémoire et sa propre révision. Chaque famille de défauts exige un acquittement distinct. |
| [.22.3](https://github.com/nephilim667/Stove-Regulation/commit/5f9555f03b4568824ea7384532ab4482da410e47) | Les deux acquittements exigent une lecture CURRENT du cycle en cours, associée à la dernière commande. |

**Publication d’une nouvelle édition** — conserver dans `Documentations/` les deux PDF courants, ce suivi et les illustrations utilisées dans `figures/`. Regrouper les documents remplacés dans un ZIP par édition, vérifier son contenu avant retrait des anciennes copies et actualiser l’[index des archives](../Archives/README.md) ainsi que les liens du README.

## Circuit hydraulique du 21 décembre 2026

Le [schéma simplifié](./figures/Circuit_hydraulique_FR.png) reprend le croquis de l’installation. Sur le primaire, le départ vers le ballon comporte une dérivation chaude vers la V3V. Le retour du ballon arrive à la seconde entrée. La sortie mélangée rejoint le poêle. Sur le secondaire, les radiateurs sont raccordés au ballon par un départ et un retour distincts.

Les fiches A44 et C38 (page R6 de chaque PDF) décrivent respectivement les raccordements et le bilan de mélange. Le modèle thermique ne permet pas de déduire le débit à partir de la seule position de vanne. Le schéma des échanges RPC du README reste séparé du circuit d’eau.

### Convention de position de la V3V

Les [trois vues de la vanne](./figures/V3V_positions_FR.png) complètent le schéma général. À 0 %, la V3V ferme le retour ballon et permet la recirculation. Entre les deux butées, les deux voies alimentent le retour du poêle. À 100 %, elle ferme la dérivation chaude et admet le retour du ballon. Ces positions décrivent le montage fourni, sans présumer du débit effectif.

Les fiches A45 et C39 (R7) distinguent la position demandée, la position rapportée et la fraction du débit issue du ballon. Pour les relevés HA, conserver cette distinction entre l’indice dans `CONFIG.Steps`, la consigne en pourcentage et `cover.current_pos`.

## Décisions fonctionnelles

Le Shelly régule localement, y compris si Home Assistant ou MQTT est indisponible. Aujourd’hui, HA sert à la supervision et MQTT permet notamment d’affiner les réglages pendant les essais. L’interface de maintenance HA viendra après la mise en production.

| Événement | Responsable | Effet |
| --- | --- | --- |
| Réponse RPC | Shelly | Termine la transaction correspondante avec succès ou erreur. Une observation conforme ne fabrique jamais cette réponse. |
| Rétablissement électrique confirmé | Primaire | Lève le défaut actif. Le défaut mémorisé reste enregistré. |
| Réarmement fonctionnel | Primaire, .22.3 | Rend une tentative simulée disponible pour un épisode ultérieur après retour stable à la normale. Chaque inhibition reste applicable. |
| Acquittement du défaut mémorisé | Utilisateur via la future interface HA | Après vérification et intervention si nécessaire, demande au primaire de lever la mémoire locale. L’historique de l’incident doit rester consultable. |

### Défaut électrique et intervention humaine

```mermaid
flowchart TD
    A[Surveillance locale] --> B{Anomalie confirmée ?}
    B -->|Non| A
    B -->|Oui| C[Défaut actif et mémorisé]
    C --> D{Rétablissement confirmé ?}
    D -->|Non| C
    D -->|Oui| E[Défaut mémorisé seul]
    E -->|Nouvelle anomalie confirmée| C
    E --> F[Vérification humaine et intervention si nécessaire]
    F --> G[Demande dans HA via MQTT]
    G --> H{Validation locale et écriture réussies ?}
    H -->|Oui| I[Mémoire visée levée]
    I --> A
    H -->|Non| J[Contrôler le défaut et relire la télémétrie]
    J --> D
```

### Deux acquittements indépendants · A46

Le [gestionnaire MQTT](https://github.com/nephilim667/Stove-Regulation/blob/5f9555f03b4568824ea7384532ab4482da410e47/src/Primary.js#L1751-L1769) attend une seule commande par message sur `shelly/stove/control`. Après vérification humaine, la future carte HA transmettra `session` (chaîne issue de `manual_session`) et `revision` (entier de la famille concernée). Elle devra relire la télémétrie pour vérifier le résultat.

| Commande | Mémoire et révision | Condition propre à la famille |
| --- | --- | --- |
| [ackPowerFault](https://github.com/nephilim667/Stove-Regulation/blob/5f9555f03b4568824ea7384532ab4482da410e47/src/Primary.js#L834-L850) | `power_fault_latched`, `power_fault_revision` | Aucun défaut électrique actif et diagnostic `OFF` ou `POWER_DETECTED`. |
| [ackDeviceFault](https://github.com/nephilim667/Stove-Regulation/blob/5f9555f03b4568824ea7384532ab4482da410e47/src/Primary.js#L766-L784) | `device_fault_latched`, `device_fault_revision` | Aucune erreur Shelly active et champ `errors` absent ou tableau vide sur une lecture exploitable. Une valeur `null` ne suffit pas. |

```mermaid
flowchart TD
    A[Demande de maintenance] --> B{Session et révision valides ?}
    B -->|Non| X[Conserver la mémoire]
    B -->|Oui| C{Lecture CURRENT ?}
    C -->|Non| X
    C -->|Oui| D{Mémoire valide et défaut levé ?}
    D -->|Non| X
    D -->|Oui| E{Écriture confirmée ?}
    E -->|Non| X
    E -->|Oui| F[Effacer la seule mémoire visée]
```

Le primaire garde le dernier code matériel principal dans `deviceFault`. Une erreur différente ou une réapparition après disparition augmente la révision. Après redémarrage, la première erreur active observée compte comme une nouvelle occurrence. Le témoin `retry_device_error_seen` reflète la présence du défaut mémorisé. Le stockage de chaque famille est contrôlé séparément par `device_storage_valid` et `power_storage_valid`.

### Lecture du cycle courant · C40

Le test [getRelayReadStatus](https://github.com/nephilim667/Stove-Regulation/blob/5f9555f03b4568824ea7384532ab4482da410e47/src/Primary.js#L1081-L1089) vérifie le cycle et la séquence de commande. Pour une commande 8 et une boucle 125, une lecture du cycle 124 associée à la commande 8 reste en `WAIT_READ`. Une sortie inconnue donne `UNKNOWN` lorsque les autres contrôles passent. Seul `CURRENT` permet de poursuivre.

Les [18 scénarios croisés](https://github.com/nephilim667/Stove-Regulation/blob/ea03eab7512b9441080cb084af450ca6406d0fe1/simulator/primary.test.cjs#L1413) couvrent notamment les deux ordres d’acquittement et les réponses tardives. Quatre échouaient en .22.2 (deux défauts électriques × lecture en cours ou en retard). L’acquittement électrique pouvait effacer la mémoire avant la réponse RPC. En .22.3, les deux demandes sont refusées. Après une lecture conforme, une nouvelle demande est nécessaire.

### Une tentative simulée par épisode, .22.3

```mermaid
flowchart TD
    A[Restaurer retryUsed] --> B{Tentative consommée ?}
    B -->|Non| C{Urgence éligible sans inhibition ?}
    C -->|Oui| D{Écriture de 1 vérifiée ?}
    D -->|Oui| E[Journaliser la simulation]
    E --> F[Attendre la fin stable]
    B -->|Oui| F
    F --> G{Écriture de 0 vérifiée ?}
    G -->|Oui| H[Tentative réarmée]
    D -->|Non| X[Inhiber la simulation]
    G -->|Non| X
    C -->|Non| I[Attendre une autre lecture]
```

Une clé `retryUsed` absente est traitée comme une première utilisation. Une valeur illisible ou une écriture non confirmée invalide `retry_storage_valid` pour la session. Le redémarrage conserve la consommation si le stockage est intact et remet à zéro le délai de stabilité. Réarmer la tentative ne lève aucun défaut. Acquitter un défaut ne réarme pas la tentative.

Les urgences superposées forment un seul épisode. [hasActiveEmergency](https://github.com/nephilim667/Stove-Regulation/blob/5f9555f03b4568824ea7384532ab4482da410e47/src/Primary.js#L1129) couvre l’urgence manuelle, le défaut d’acquisition, le départ critique et l’urgence thermique calculée. Attendre la disparition de toutes les causes, une lecture courante, une transaction résolue sans erreur, une sortie cohérente avec la régulation et la puissance, sans défaut actif. Une lecture indisponible interrompt la validation.

[observeEmergencyRetry](https://github.com/nephilim667/Stove-Regulation/blob/5f9555f03b4568824ea7384532ab4482da410e47/src/Primary.js#L1180-L1215) ne commande aucune sortie. Le premier cycle cohérent fixe l’origine. Si le temps écoulé atteint une à deux périodes incluses (10 à 20 s par défaut), la simulation se réarme. Un dépassement de deux périodes ou un recul de l’horloge relance la mesure. Toute nouvelle urgence ou commande annule la temporisation. Une anomalie active empêche le réarmement. Un défaut mémorisé ou un défaut Shelly non acquitté interdit la tentative même après réarmement.

La simulation exige une urgence manuelle ou thermique calculée. Le départ critique brut seul et le défaut d’acquisition empêchent le réarmement, sans suffire à déclencher la tentative. En reprise critique à sortie inconnue, le banc observe une demande ON initiale par session. La simulation ne produit aucun appel Switch.Set supplémentaire.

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

**Exemple en .21.2** — commande ON sans réponse, sortie ON à 0 W. Avec les valeurs par défaut et des lectures régulières, première lecture qualifiée à 30 s, confirmation de `NO_POWER` à 50 s. À 60 s, on obtient `MATCH` et quatre lectures sur 30 s. La commande reste en attente. La sortie, la puissance et le débit hydraulique sont trois informations distinctes.

## Historique du démarrage critique, .18 à .20

### Matrice de simulation

Chaque ligne démarre sur une instance neuve, corps à 47 °C. Le banc répète 18 lectures identiques espacées de 10 s sans acquitter les commandes. « 1 ON » signifie une demande au premier cycle et aucune répétition pendant l’essai.

| Départ / retour (°C) | État lu | .18 | .19 |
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

**Évolution en .20** — en l’absence de `switch:0`, les essais à 96/94 et 96/81 °C donnent tous deux une seule demande ON. Un échec complet de lecture suit le traitement du défaut d’acquisition.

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

1. **.22.3 validée en simulation** — avant la mise en production, confronter les décisions aux traces thermiques et CSV, puis vérifier sur matériel les hypothèses du banc. La réémission réelle reste désactivée.
2. **Après mise en production du script** — ouvrir le chantier Home Assistant décrit ci-dessous.

Le compactage Python et la génération de `dist/` restent séparés de la régulation. L’adaptation des réglages selon le bois brûlé fera l’objet d’un travail ultérieur.

## Chantier Home Assistant après mise en production

- **Télémétrie** — recenser les champs du script déployé, documenter unités, valeurs absentes et états, puis les intégrer à HA.
- **CSV** — adapter la génération aux nouveaux champs et conserver les horodatages et versions nécessaires à la comparaison des essais.
- **Dashboard Stove Management** — reprendre les courbes et distinguer demande, état de sortie, consommation et défauts.
- **Maintenance** — notifier et historiser les incidents, afficher défaut actif et mémorisé, demander confirmation humaine et transmettre la session et la révision courantes. Conserver la trace après acquittement et afficher les refus ou l’absence de réponse.

Aucun bouton physique supplémentaire n’est prévu. Le transport MQTT existe déjà. Le choix de HA comme interface humaine ne constitue pas un contrôle de l’origine des messages par le script.
