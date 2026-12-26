# Suivi de travail du primaire

## 26 décembre 2026 · Volumes du circuit

Le volume total d’eau de l’installation est estimé à **700 L** en additionnant les volumes du ballon tampon (**500 L**), des tuyauteries de transport, des radiateurs et du bouilleur. La part de ce volume qui intervient dans les échanges thermiques dépend du régime de circulation. La correction documentaire concerne les fiches A44, A48 et C38 et ne modifie aucun réglage.

## 25 décembre 2026 · B5.8.2

L’édition primaire 0.1.19 conserve ses mesures du 24 décembre. Après le correctif de `lockMsg` dans [e61737e](https://github.com/nephilim667/Stove-Regulation/commit/e61737ea9389400c5a32aa010122f47b3aa84b30), la source gagne un octet. Voir les [mesures actualisées](../Compactor/Suivi_Compactor.md) et le [protocole du banc](../Simulator/Suivi_Simulator.md). La prochaine itération B5.8.3.1 concerne la lecture du fichier source.

## Point de reprise du 24 décembre 2026

Référence de simulation [B5.7.4.2](https://github.com/nephilim667/Stove-Regulation/blob/e6d97a46eafe5cee5dde534b988212886ac27fc5/src/Primary.js) · [Banc B5.7.4.3](https://github.com/nephilim667/Stove-Regulation/commit/37eac4787c186d4ab192356b87f03a2ecfacda2b) · [316 tests réussis dans GitHub Actions](https://github.com/nephilim667/Stove-Regulation/actions/runs/51609786619). La reprise reste simulée. La mise en production et la nouvelle interface de maintenance sont à venir.

**Édition 0.1.20** · [Architecture et flux](./Primary_Architecture_et_flux_v0.1.20_FR.pdf) · [Cahier mathématique](./Primary_Cahier_mathematique_v0.1.20_FR.pdf). À chaque évolution fonctionnelle documentée, mettre les deux PDF à jour avec les diagrammes et les références du code.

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
| [B5.4.1 à B5.4.3](https://github.com/nephilim667/Stove-Regulation/commit/ba8af443786a6f3639795382f4fd8150bb3acb3d) | Fin de palier à chaud et deux profils de feu au ralenti. |
| [B5.4.4](https://github.com/nephilim667/Stove-Regulation/commit/e79206e634a785d5bce9cabae85833d6e7d14c5e) | Rallumage, gain thermique, verrou et reprise MQTT. |
| [B5.4.5](https://github.com/nephilim667/Stove-Regulation/commit/4483347eeacf3c3a30e94b9302e738a715c5e00e) | Réglage du seuil en cours de stagnation. |
| [B5.4.6.1](https://github.com/nephilim667/Stove-Regulation/commit/cafc4fb943326befb810c4622877d0ea5df4b6a9) | Le départ critique seul peut rendre la tentative simulée éligible. |
| [B5.4.6.2](https://github.com/nephilim667/Stove-Regulation/commit/da2f3aa0e282fb3355f0913243092bbfd94b8556) | Retrait du seuil lissé à 75 °C. Départ critique brut à 90 °C par défaut. |
| [B5.4.6.3](https://github.com/nephilim667/Stove-Regulation/commit/f9dac0d165367f65e1697fceecfb87ebcdabf982) | Hystérésis, configuration MQTT et reprise pendant chacun des quatre paliers. |
| [B5.5.1](https://github.com/nephilim667/Stove-Regulation/commit/69ada804ba0da218ae7162449ced267709bc935f) | Arrêt MQTT accepté, remise à zéro du palier et verrouillage. |
| [B5.6.2](https://github.com/nephilim667/Stove-Regulation/commit/7f0ff2698f2b97e47a5bad39779a5172678e27bd) | Contrat de 65 champs avec `body_temp_raw` et `extinction_locked`. |
| [B5.7.1](https://github.com/nephilim667/Stove-Regulation/commit/af372aa9b933a9bcafeebb3b9f071d41a0758622) | Seuil de stagnation par défaut de 4 °C. |
| [B5.7.3.1](https://github.com/nephilim667/Stove-Regulation/commit/915996a47a4d9c9a5472a680d8b91d930aa616f6) | Détection de puissance au-dessus de 5 W et confirmation sur 20 s. |
| [B5.7.4.2](https://github.com/nephilim667/Stove-Regulation/commit/e6d97a46eafe5cee5dde534b988212886ac27fc5) | Publication de `-1` dans `number:200` pendant toute urgence active. |
| [B5.7.4.3](https://github.com/nephilim667/Stove-Regulation/commit/37eac4787c186d4ab192356b87f03a2ecfacda2b) | Dix tests du signal d’urgence, des superpositions et du retour au palier courant. |

**Publication d’une nouvelle édition** — Les deux PDF courants et ce suivi restent dans `Documentations/Primary/`. Les figures communes restent dans `Documentations/figures/`. Vérifier le ZIP des documents remplacés dans `Archives/Primary/` avant de retirer les anciennes copies. Actualiser les [archives](../../Archives/README.md), l’[index](../README.md) et le [README](../../README.md).

## B5.7.4 — Signal d’urgence et palier interne

**Le primaire publie la demande. L’ouverture à 100 % reste à implémenter et à vérifier côté V3V.** Tant que la vanne ne traite pas cette valeur, sa position ne peut pas être déduite du signal. Une perte de communication reste un cas distinct.

```mermaid
flowchart TD
    M["Urgence MQTT"] --> E{"Au moins une urgence active ?"}
    A["Acquisition en défaut ou en récupération"] --> E
    C["Départ critique avec hystérésis"] --> E
    D["Delta qualifié par la pente"] --> E
    E -->|Oui| U["Palier interne à 0 et signal à −1"]
    E -->|Non| P["Signal égal au palier courant de 0 à 4"]
    U --> V["Synchroniser number:200"]
    P --> V
```

[La synchronisation du primaire](https://github.com/nephilim667/Stove-Regulation/blob/e6d97a46eafe5cee5dde534b988212886ac27fc5/src/Primary.js#L1016) compare la valeur exposée à la dernière écriture. La sentinelle interne `-99` sert uniquement à invalider le cache. Un composant absent peut être synchronisé dès son retour si l’urgence persiste. Un défaut électrique ou matériel seul ne suffit pas à activer le signal.

**Exemple de superposition.** Une urgence MQTT interrompt le palier 3. Le départ atteint 90 °C. La levée manuelle laisse le signal à −1, y compris à 85 °C. À 84,9 °C sans autre urgence, il revient à zéro. Le palier 3 ne reprend pas. Après défaut d’acquisition, les réglages actuels exigent 18 mesures valides continues. Le démarrage nominal seul ne déclenche pas ce défaut.

La [V3V actuelle](https://github.com/nephilim667/Stove-Regulation/blob/37eac4787c186d4ab192356b87f03a2ecfacda2b/src/V3V.js#L317) traite les paliers 1 à 4 et la régulation à zéro. La future règle à −1 devra être vérifiée notamment lorsque le relais est déclaré OFF. Les dix cas B5.7.4.3 couvrent le primaire uniquement.

## B5.5 à B5.7 — Commandes, mesures et réglages

- **Arrêt manuel.** Un arrêt MQTT accepté en marche pose le verrou, annule la progression et synchronise zéro avant l’acquittement RPC. Une urgence active empêche cet arrêt. La reprise ne restaure aucun palier.
- **Télémétrie.** Le [contrat des 65 propriétés](../../simulator/primary.test.cjs#L1887) est testé pour `OK`, `TEMP_INVALID` et `RPC_ERROR`. Dans le CSV, conserver séparément `emergency_active`, `extinction_step` et `extinction_locked`. Aucune colonne supplémentaire ne doit être supposée pour la position réelle de la vanne.
- **Stagnation.** La valeur de démarrage de `StabilityMinDelta` est 4 °C. Une modification dynamique seule ne persiste pas au redémarrage. Le profil de 4,9 °C sur une heure laisse le compteur à zéro avec ce réglage.
- **Migration HA.** Sur les 27 commandes numériques du YAML du 13 décembre, les 754 valeurs individuelles essayées sur 21 clés sont acceptées. Retirer `SmoothingMinutes`, `StdDeactivationDelta`, `EmergencyWaterTemp`, `MinWaterTemp` et `HeatPumpProtectionDiff`. Afficher `SmoothingSeconds` et `CheckIntervalMs` en lecture seule. La nouvelle logique critique porte sur le départ brut. Ne pas recopier 75 °C dans `CriticalWaterTemp`.

### Diagnostic électrique du Wilo Para 15/6-43/SC

```mermaid
flowchart TD
    A{"Lecture exploitable ?"} -->|Non| B["Effacer la temporisation candidate"]
    A -->|Oui| C{"Relais et puissance cohérents au seuil de 5 W ?"}
    C -->|Non| D["Qualifier NO_POWER ou UNEXPECTED_POWER"]
    C -->|Oui| E["Qualifier le retour normal si défaut actif"]
    D --> F{"Même anomalie depuis 20 s ?"}
    F -->|Oui| G["Activer et mémoriser le défaut"]
    F -->|Non| H["Continuer les observations"]
    E --> I["Après 20 s lever le défaut actif et garder la mémoire"]
```

La détection exige une puissance strictement supérieure à 5 W. À 5 W, une sortie ON donne `NO_POWER` et une sortie OFF donne `OFF`. Une mesure absente ou négative donne `UNKNOWN`. La confirmation dépend des lectures qualifiées, notamment après un dépassement RPC.

Du 16 au 23 décembre, les 3 803 lignes de puissance et 161 événements de relais dédoublonnés ont été rapprochés en heure de Paris. Les relevés ci-dessous excluent les données inconnues, les 20 s de part et d’autre des transitions et l’intervention du 18 entre 14 h 12 et 16 h 45.

| Régime | Lectures | Minimum | Médiane | Maximum |
|---|---:|---:|---:|---:|
| ON avant intervention | 1 097 | 29,3 W | 45,1 W | 47,3 W |
| ON après intervention | 2 444 | 43,9 W | 45,1 W | 45,5 W |
| OFF avant et après | 18 | 0 W | 0 W | 0 W |

Le 23 à 01 h 19, HA indique 45,3 W après OFF, puis zéro environ 23 s plus tard. Le banc teste une seule lecture positive entre deux zéros. Vérifier la durée réelle côté RPC avec `relay_power_w`, `relay_read_status`, `power_diag` et les deux états de défaut. La consommation ne mesure pas le débit.

## B5.8.1 — Relevé matériel et prochaine étape

Le Shelly 1PM Gen4 sous firmware 2.2.2 expose les températures 100 (retour), 101 (corps), 102 (départ), le relais 0 et `number:200` de −1 à 5, par pas de 1, non persistant avec valeur initiale 0. Le primaire interroge la sortie 0 du secondaire tous les six cycles en régime nominal. Le premier échec invalide la lecture et le troisième ramène l’état rapporté à OFF.

| Mesure du 24 décembre | Résultat |
|---|---|
| Script 1, Watchdog | 210 octets courants, pic individuel de 728. Vérifie le script 2 toutes les 60 s et demande son démarrage si la réponse indique un arrêt. |
| Script 2, primaire historique | 27 584 octets de source, 5 782 octets courants, pic de 21 364 octets. |
| Mémoire JavaScript partagée | 25 200 octets au total dont 19 208 libres à la lecture. Les pics ne sont pas nécessairement simultanés. |
| Candidat e6d97a4 | 77 943 octets UTF-8. Essai en mémoire à 49 041 octets, soit 37,1 % de réduction. |

**Programme B5.8.2 au 24 décembre.** Définir les règles de compactage, puis préparer l’outil Python, le contrôle d’équivalence et l’intégration continue. L’essai Node.js conserve les identifiants, retire les commentaires et réduit les espaces entre les éléments lexicaux. L’arbre syntaxique hors positions est identique et les 316 tests passent. Aucun fichier de production n’est livré par cet essai. La capacité de chargement, les pics mémoire et le fonctionnement du candidat sur Shelly restent à qualifier.

## B5.4 — Bilan de la campagne thermique

Le [banc de simulation](../../simulator/README.md) exécute 316 tests, dont 28 pour B5.4. Les essais reproductibles utilisent des profils synthétiques. Les anciens journaux décrivent le script déployé à l’époque, avec les paramètres de chaque flambée.

| Étape | Observation et portée du test |
| --- | --- |
| B5.4.1 | Le 17 décembre à 00 h 05, le départ publié vaut 79,3 °C. Depuis B5.4.6.2, ce niveau seul ne bloque plus la fin du palier 4. Un départ brut à 90 °C au dernier cycle l’interrompt. |
| B5.4.2 et B5.4.3 | Feu au ralenti, flammes observées. À un seuil de 4 °C, un ΔT constant de 3,4 °C autorise le palier 1 et 4,5 °C empêche la stagnation. La durée compte autant que le point mesuré. |
| B5.4.4 | Le 18 à 06 h 54, le gain corps − retour vaut 0,3 °C. Même sans verrou, le profil reconstruit ne déclenche pas la chauffe rapide. La commande MQTT reprend la main. |
| B5.4.5 | Le 18 à 21 h 39, le seuil passe de 5 à 4 °C via 4,5 °C. À ΔT 4,2 °C, le cycle suivant annule l’observation. À 23 h 03, l’ancien script signale une inversion après 40 s au palier 1. Ce sont deux événements distincts. |
| B5.4.6 | C33 est résolue dans le logiciel. Le contrôle par moyenne à 75 °C disparaît. La réponse hydraulique et la compatibilité des limites avec l’installation restent à confirmer. |

### C33 — Départ brut et urgence par ΔT

Les valeurs ci-dessous sont les réglages par défaut de [Primary.js](https://github.com/nephilim667/Stove-Regulation/blob/e6d97a46eafe5cee5dde534b988212886ac27fc5/src/Primary.js#L30). Le plafond logiciel de 95 °C borne la saisie de `CriticalWaterTemp`. Il ne déclenche aucune action distincte.

```mermaid
stateDiagram-v2
    state "Départ hors critique" as Normal
    state "Départ critique actif" as Critique
    [*] --> Normal
    Normal --> Critique : Départ brut ≥ 90 °C
    Critique --> Critique : Départ brut ≥ 85 °C
    Critique --> Normal : Départ brut inférieur à 85 °C
```

Pour une mesure valide, `critical_outlet_raw` décrit le franchissement immédiat et `critical_outlet_active` conserve l’état avec hystérésis. Si le départ est invalide, le franchissement est inconnu. La fin du mode critique ne demande pas OFF.

L’option B sépare les causes. `isEmergency` qualifie uniquement le delta sur fenêtre complète avec ΔT ≥ 13 °C et pente du corps ≥ 0,30 °C/min par défaut. `hasActiveEmergency()` agrège ce résultat, le départ critique, l’urgence manuelle et le défaut d’acquisition.

### Extinction progressive et reprise

```mermaid
flowchart TD
    A["Régulation en marche"] --> B{"Urgence active ?"}
    B -->|Oui| U["Annuler le palier et exposer −1"]
    U --> K["Réévaluer au cycle suivant"]
    B -->|Non| D{"Observation admissible ?"}
    D -->|Oui| E["20 min de stagnation"]
    E --> F["Palier 1 à 4, 10 min chacun"]
    F --> G{"Reprise détectée ?"}
    G -->|Oui| C["Effacer la progression"]
    G -->|Non| H{"Fin du palier 4 ?"}
    H -->|Non| F
    H -->|Oui| I{"Arrêt accepté ?"}
    I -->|Oui| J["Demande OFF et verrou"]
    I -->|Non| K["Réévaluer au cycle suivant"]
    D -->|Non| K
    C --> K
```

Le primaire réévalue l’urgence et la reprise à chaque cycle. La fenêtre doit être complète pour progresser. En l’absence de dérogation, l’observation commence avec un ΔT au plus égal au seuil, une pente du corps sous le seuil de chauffe et une pente du ΔT inférieure à 0,50 °C/min. La reprise peut venir du corps, du dépassement du seuil de stagnation ou d’une hausse de plus de 0,3 °C par rapport au ΔT de référence.

La fermeture progressive de la V3V vise à réduire la contribution du ballon de 500 L à l’inertie du primaire pour rendre la chauffe résiduelle perceptible. À 79,3 °C au départ et 77,2 °C au retour, le banc impose une hausse du corps de 0,9 °C en 170 s. Les quatre essais interrompent chacun le palier visé. La relation entre position de vanne et débit reste à mesurer.

### Reproduire les essais thermiques

```sh
node --test --test-name-pattern='B5[.]4[.]' simulator/primary.test.cjs
```

Les CSV du 16 au 21 décembre contiennent des valeurs publiées qui peuvent être filtrées et arrondies. Les injecter comme données brutes peut introduire un deuxième lissage. À partir d’une divergence de commande, le circuit observé suit la décision historique. Les comparaisons de seuils restent exploratoires. Depuis B5.7.1, 4 °C est la valeur par défaut. Les essais de reprise historiques configurent explicitement 5,5 °C.

## Circuit hydraulique du 21 décembre 2026

Le [schéma simplifié](../figures/Circuit_hydraulique_FR.png) reprend le croquis de l’installation. Sur le primaire, le départ vers le ballon comporte une dérivation chaude vers la V3V. Le retour du ballon arrive à la seconde entrée. La sortie mélangée rejoint le poêle. Sur le secondaire, les radiateurs sont raccordés au ballon par un départ et un retour distincts.

Les fiches A44 et C38 (page R6 de chaque PDF) décrivent respectivement les raccordements et le bilan de mélange. Le modèle thermique ne permet pas de déduire le débit à partir de la seule position de vanne. Le schéma des échanges RPC du README reste séparé du circuit d’eau.

### Convention de position de la V3V

Les [trois vues de la vanne](../figures/V3V_positions_FR.png) complètent le schéma général. À 0 %, la V3V ferme le retour ballon et permet la recirculation. Entre les deux butées, les deux voies alimentent le retour du poêle. À 100 %, elle ferme la dérivation chaude et admet le retour du ballon. Ces positions décrivent le montage fourni, sans présumer du débit effectif.

Les fiches A45 et C39 (R7) distinguent la position demandée, la position rapportée et la fraction du débit issue du ballon. Pour les relevés HA, conserver cette distinction entre l’indice dans `CONFIG.Steps`, la consigne en pourcentage et `cover.current_pos`.

## Décisions fonctionnelles

Le Shelly régule localement, y compris si Home Assistant ou MQTT est indisponible. Aujourd’hui, HA sert à la supervision et MQTT permet notamment d’affiner les réglages pendant les essais. L’interface de maintenance HA viendra après la mise en production.

| Événement | Responsable | Effet |
| --- | --- | --- |
| Réponse RPC | Shelly | Termine la transaction correspondante avec succès ou erreur. Une observation conforme ne fabrique jamais cette réponse. |
| Rétablissement électrique confirmé | Primaire | Lève le défaut actif. Le défaut mémorisé reste enregistré. |
| Réarmement fonctionnel | Primaire, B5.4.6.3 | Rend une tentative simulée disponible pour un épisode ultérieur après retour stable à la normale. Chaque inhibition reste applicable. |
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

Le [gestionnaire MQTT](https://github.com/nephilim667/Stove-Regulation/blob/e6d97a46eafe5cee5dde534b988212886ac27fc5/src/Primary.js#L1731) attend une seule commande par message sur `shelly/stove/control`. Après vérification humaine, la future carte HA transmettra `session` (chaîne issue de `manual_session`) et `revision` (entier de la famille concernée). Elle devra relire la télémétrie pour vérifier le résultat.

| Commande | Mémoire et révision | Condition propre à la famille |
| --- | --- | --- |
| [ackPowerFault](https://github.com/nephilim667/Stove-Regulation/blob/e6d97a46eafe5cee5dde534b988212886ac27fc5/src/Primary.js#L832) | `power_fault_latched`, `power_fault_revision` | Aucun défaut électrique actif et diagnostic `OFF` ou `POWER_DETECTED`. |
| [ackDeviceFault](https://github.com/nephilim667/Stove-Regulation/blob/e6d97a46eafe5cee5dde534b988212886ac27fc5/src/Primary.js#L764) | `device_fault_latched`, `device_fault_revision` | Aucune erreur Shelly active et champ `errors` absent ou tableau vide sur une lecture exploitable. Une valeur `null` ne suffit pas. |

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

Le test [getRelayReadStatus](https://github.com/nephilim667/Stove-Regulation/blob/e6d97a46eafe5cee5dde534b988212886ac27fc5/src/Primary.js#L1081) vérifie le cycle et la séquence de commande. Pour une commande 8 et une boucle 125, une lecture du cycle 124 associée à la commande 8 reste en `WAIT_READ`. Une sortie inconnue donne `UNKNOWN` lorsque les autres contrôles passent. Seul `CURRENT` permet de poursuivre.

Les [18 scénarios croisés](https://github.com/nephilim667/Stove-Regulation/blob/ea03eab7512b9441080cb084af450ca6406d0fe1/simulator/primary.test.cjs#L1413) couvrent notamment les deux ordres d’acquittement et les réponses tardives. Quatre échouaient en .22.2 (deux défauts électriques × lecture en cours ou en retard). L’acquittement électrique pouvait effacer la mémoire avant la réponse RPC. En .22.3, les deux demandes sont refusées. Après une lecture conforme, une nouvelle demande est nécessaire.

### Une tentative simulée par épisode, B5.4.6.3

```mermaid
flowchart TD
    A[Restaurer retryUsed] --> B{Tentative consommée ?}
    B -->|Non| C{"Manuelle, critique ou par ΔT, sans inhibition ?"}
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

Les urgences superposées forment un seul épisode. [hasActiveEmergency](https://github.com/nephilim667/Stove-Regulation/blob/e6d97a46eafe5cee5dde534b988212886ac27fc5/src/Primary.js#L1127) couvre l’urgence manuelle, le défaut d’acquisition, le départ critique et l’urgence thermique calculée. Attendre la disparition de toutes les causes, une lecture courante, une transaction résolue sans erreur, une sortie cohérente avec la régulation et la puissance, sans défaut actif. Une lecture indisponible interrompt la validation.

[observeEmergencyRetry](https://github.com/nephilim667/Stove-Regulation/blob/e6d97a46eafe5cee5dde534b988212886ac27fc5/src/Primary.js#L1180) ne commande aucune sortie. Le premier cycle cohérent fixe l’origine. Si le temps écoulé atteint une à deux périodes incluses (10 à 20 s par défaut), la simulation se réarme. Un dépassement de deux périodes ou un recul de l’horloge relance la mesure. Toute nouvelle urgence ou commande annule la temporisation. Une anomalie active empêche le réarmement. Un défaut mémorisé ou un défaut Shelly non acquitté interdit la tentative même après réarmement.

Une urgence manuelle, un départ critique brut ou une urgence par ΔT peuvent chacun rendre la tentative simulée éligible. Un défaut d’acquisition seul empêche le réarmement sans autoriser la tentative. En reprise critique à sortie inconnue, le banc observe une demande ON initiale par session. La simulation ne produit aucun appel Switch.Set supplémentaire.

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

### Matrice de simulation historique

Ces essais utilisaient le seuil brut de 95 °C. Depuis B5.4.6.2, les deux cas de frontière à froid sont 89,9 et 90 °C par défaut.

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

Le [banc logiciel](../../simulator/README.md) mesure les commandes émises. Il ne valide ni le débit hydraulique ni les protections de l’installation.

## Ordre de travail

1. **Avant production** — définir le compactage Python, vérifier l’équivalence et la CI, puis qualifier le module, le Watchdog et le retour arrière. Vérifier les commandes MQTT encore actives. La V3V actuelle ne traite pas `-1`. La réémission réelle reste désactivée. Le banc ne valide ni le débit ni la protection physique.
2. **Dès la mise en production** — enregistrer les nouveaux CSV avant de refaire le dashboard. Dater chaque changement de configuration et conserver le schéma historique.
3. **Campagnes terrain** — confronter démarrage, combustion lente, quatre paliers et reprise aux températures brutes. Vérifier la relation entre position V3V et mélange sur les périodes stabilisées.
4. **Évolution V3V** — traiter la demande d’ouverture à 100 % sur `-1`, puis étudier des paliers proportionnels à l’ouverture initiale sans réouverture pendant la fermeture. Ne pas déduire une fraction de débit du seul pourcentage de position.

5. **Secondaire et harmonisation** — reprendre le secondaire après la V3V. Les profils de combustion par essence et conditionnement du bois restent en attente jusqu’à la fin de ces travaux.

## Chantier Home Assistant après mise en production

Avant la migration, supprimer `EmergencyWaterTemp` des lots envoyés sur `shelly/stove/config/set`. Une seule clé inconnue fait rejeter tout le lot. Lire la configuration publiée pour confirmer les valeurs appliquées.

| Pour les prochains CSV | Données à conserver |
| --- | --- |
| Contexte | Horodatage, compteur, version du script, SHA et changements de réglages. Conserver les lacunes et les valeurs nulles. |
| Températures | `water_out_raw`, `water_in_raw`, `body_temp_raw`, `water_out`, `water_in`, `body_temp`, `body_slope`, `delta`, `delta_slope`, `thermal_window_ready`. |
| Urgences | Retirer `emergency_temp` et `water_temp_threshold_exceeded` du nouveau schéma. Distinguer `critical_outlet_raw`, `critical_outlet_active`, `emergency_delta` et `emergency_active`. |
| Décisions | `running`, `relay`, `relay_read_status`, `restart_candidate`, `extinction_step`, `extinction_locked`, `extinction_interrupted_at_step`. |

Le contrat inclut `body_temp_raw` et `extinction_locked` depuis B5.6.2. Une température brute de 0 °C reste une mesure valide. Une absence de mesure reste `null`. Le verrou reste lisible en mode dégradé.

- **Télémétrie** — recenser les champs du script déployé, documenter unités, valeurs absentes et états, puis les intégrer à HA.
- **CSV** — adapter la génération aux nouveaux champs et conserver les horodatages et versions nécessaires à la comparaison des essais.
- **Dashboard Stove Management** — reprendre les courbes et distinguer demande, état de sortie, consommation et défauts.
- **Maintenance** — notifier et historiser les incidents, afficher défaut actif et mémorisé, demander confirmation humaine et transmettre la session et la révision courantes. Conserver la trace après acquittement et afficher les refus ou l’absence de réponse.

Aucun bouton physique supplémentaire n’est prévu. Le transport MQTT existe déjà. Le choix de HA comme interface humaine ne constitue pas un contrôle de l’origine des messages par le script.
