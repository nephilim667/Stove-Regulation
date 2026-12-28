# Stove-Regulation

[![Simulation du primaire](https://github.com/nephilim667/Stove-Regulation/actions/workflows/simulator.yml/badge.svg?branch=main)](https://github.com/nephilim667/Stove-Regulation/actions/workflows/simulator.yml)
[![Validation du compacteur](https://github.com/nephilim667/Stove-Regulation/actions/workflows/compactor.yml/badge.svg?branch=main)](https://github.com/nephilim667/Stove-Regulation/actions/workflows/compactor.yml)

**Trois modules Shelly pilotent le chauffage principal d’une maison équipée d’un poêle bouilleur à bois, d’un ballon tampon de 500 litres et de radiateurs.**

[Schéma hydraulique](#circuit-hydraulique-simplifié) · [Architecture logicielle](#trois-responsabilités-locales) · [Tests et limites](#validation-et-limites-actuelles) · [Documentation](#documentation)

## Réguler un chauffage en service

**Quand arrêter le circulateur après la dernière flambée ?** Trop tôt, et les braises peuvent encore chauffer l’eau du poêle. Trop tard, et une partie de la chaleur stockée dans le ballon risque de repartir vers le poêle qui refroidit. Le feu est alimenté à la main. Le logiciel doit en suivre l’évolution à partir de trois températures mesurées sur le corps du poêle, au départ et au retour de l’eau.

- **En service** — Le script historique pilote le circulateur primaire. Home Assistant enregistre les mesures et les décisions.
- **En simulation** — Le banc Node.js exécute la nouvelle régulation du primaire, y compris les scénarios de panne du relais et de perte de communication.
- **En développement** — Le compacteur Python analyse le fichier source. La génération du script de production et sa qualification sur Shelly restent à réaliser.

> [!WARNING]
> **Projet expérimental en cours de validation.** Les scripts et leurs réglages décrivent une installation particulière. La reprise après discordance du relais reste simulée. Les essais logiciels ne valident ni la circulation réelle de l’eau ni la sécurité de l’installation. Les protections thermiques et électriques indépendantes restent indispensables.

## Compétences techniques mises en œuvre

| Domaine | Exemple dans le projet |
| --- | --- |
| Architecture logicielle et systèmes embarqués | Répartir la régulation entre [trois scripts autonomes](#trois-responsabilités-locales) et tenir compte de la mémoire disponible sur les modules Shelly. |
| Régulation et modélisation thermique | Combiner pentes de température, écarts départ-retour et hystérésis pour [suivre une extinction en quatre paliers](#extinction-et-reprise). |
| Instrumentation et analyse de données | Croiser les courbes Home Assistant, les relevés CSV, les journaux MQTT et les observations du foyer pour identifier les erreurs de mesure. |
| IoT et résilience | Distinguer une commande RPC, l’état du relais et la puissance consommée. [Conserver les défauts connus](./Documentations/Primary/Suivi_Primary.md) quand une lecture échoue. |
| Tests et simulation | Reproduire les incidents avec une horloge virtuelle, des sondes et des réponses RPC simulées dans le [banc Node.js](./simulator/primary.test.cjs). |
| Outillage et intégration continue | Caractériser les sources avec [Python](./tools/compact.py). Automatiser les tests JavaScript, [pytest](./tests/test_compact.py) et les contrôles Ruff dans deux workflows GitHub Actions. |
| Documentation technique | Relier les décisions de conception, les modèles mathématiques et les résultats d’essai aux [révisions étudiées](#documentation). |

Au 26 décembre 2026, les deux workflows ont validé [316 tests du primaire](https://github.com/nephilim667/Stove-Regulation/actions/runs/52006649732) et [12 tests du compacteur](https://github.com/nephilim667/Stove-Regulation/actions/runs/52006649771) sur la même révision.

## Du premier automatisme au banc de simulation

1. **Partir des mesures.** Au départ, quelques seuils commandaient le circulateur et la vanne trois voies restait ouverte à 100 %. Une sonde mal placée faisait apparaître une inversion thermique en pleine chauffe. La correction de sa position, de son contact avec le tuyau et de son isolation a permis de revoir les règles qui compensaient cette erreur.
2. **Expliquer un redémarrage tardif.** Après l’arrêt du circulateur, l’écart entre départ et retour pouvait augmenter puis diminuer alors que le corps du poêle continuait de refroidir. Ce phénomène suffisait à provoquer un redémarrage plusieurs heures après la flambée.
3. **Revoir la décision d’arrêt.** Un verrou limite ces redémarrages. Pendant les quatre paliers d’observation, une reprise de la chauffe peut interrompre la séquence d’extinction et relancer la régulation.
4. **Rejouer les incidents avant déploiement.** Le banc de simulation permet de modifier la logique et de tester les défaillances pendant que la version historique continue de chauffer la maison. Les deux workflows vérifient séparément le primaire et les outils qui préparent sa mise en production.

## Installation hydraulique

### Circuit hydraulique simplifié

![Le départ chaud du poêle se divise vers le ballon et la V3V. La vanne mélange la dérivation chaude et le retour du ballon vers le poêle. Les radiateurs ont leur propre boucle sur le ballon.](./Documentations/figures/Circuit_hydraulique_FR.png)

Le volume total d’eau de l’installation est estimé à **700 L** en additionnant les volumes du ballon tampon (**500 L**), des tuyauteries de transport, des radiateurs et du bouilleur.

**Circuit primaire.** Le départ chaud du poêle rejoint le ballon tampon. Une dérivation en amont du ballon alimente la vanne trois voies (V3V). La vanne mélange l’eau chaude de cette dérivation avec l’eau qui revient du ballon. La sortie mélangée rejoint le poêle.

**Circuit secondaire.** Le ballon alimente les radiateurs. Leur retour rejoint directement le ballon, sur un raccordement distinct du retour primaire qui alimente la V3V.

Ce schéma reprend le croquis du 21 décembre 2026. Les flèches indiquent le sens de circulation. Les hauteurs des piquages, les positions des circulateurs et des sondes, les liaisons électriques et les organes de sécurité sont omis.

### Les trois positions de la V3V

Sur cette installation, **ouvrir la vanne augmente le passage côté retour du ballon**. La sortie commune est toujours dirigée vers le poêle.

![Recirculation à 0 %, mélange en position intermédiaire et passage par le ballon à 100 %](./Documentations/figures/V3V_positions_FR.png)

| Position | Trajet de l’eau en circulation |
| --- | --- |
| **0 % · Recirculation** | La voie du retour ballon est fermée. L’eau du départ chaud revient au poêle par la dérivation. |
| **Entre 0 et 100 % · Mélange** | Le départ se partage entre le ballon et la dérivation. Le retour du ballon et l’eau de la dérivation se mélangent dans la V3V. |
| **100 % · Ouverture totale** | La dérivation chaude est fermée. Le départ va au ballon et le retour du ballon traverse la V3V vers le poêle. |

Le trait noir marque la voie fermée. Les dessins montrent les trajets idéaux du primaire. [V3V.js](./src/V3V.js) envoie la position demandée par `Cover.GoToPosition` et lit la position rapportée dans `cover.current_pos`. Une position de 30 % ne permet pas de conclure que 30 % du débit provient du ballon.

## Trois responsabilités locales

Chaque module exécute son propre script. Les modules échangent des états sur le réseau local via les interfaces RPC de Shelly. La régulation doit continuer à fonctionner lorsque Home Assistant est indisponible.

| Script | Responsabilité |
| --- | --- |
| [Primary.js](./src/Primary.js) | Mesurer le départ, le retour et le corps du poêle. Décider de la circulation primaire, suivre l’extinction et surveiller le relais et la puissance consommée. |
| [V3V.js](./src/V3V.js) | Régler le mélange entre la recirculation locale et le circuit du ballon. Lire le palier d’extinction du primaire et adapter l’ouverture de la vanne. |
| [Secondary.js](./src/Secondary.js) | Piloter la distribution vers les radiateurs selon les températures du ballon et l’état du primaire. |

### Échanges entre les scripts

Chaque flèche va du script qui interroge vers le module interrogé.

```mermaid
flowchart TD
    V["V3V.js"] -->|État du relais et signal virtuel| P["Primary.js"]
    V -->|État de la sortie 0| S["Secondary.js"]
    P -->|Lecture du secondaire| S
    S -->|Lecture du primaire| P
```

Home Assistant assure la supervision. L’intégration de la nouvelle télémétrie, les CSV, la refonte du dashboard et les cartes de maintenance avec acquittement humain suivront la mise en production du script. MQTT permet de consulter les diagnostics, de modifier les paramètres autorisés et de transmettre des commandes explicites. Le primaire expose aussi son palier d’extinction à la V3V via le composant virtuel Shelly `number:200`.

> [!IMPORTANT]
> Dans la version candidate, `number:200` vaut **−1 tant qu’une urgence du primaire est active**. La V3V actuelle ne traite pas cette valeur. L’ouverture à 100 % est une exigence de la future V3V, à vérifier avant de compter sur cette fonction.

## Comment le primaire prend une décision

Le différentiel hydraulique est défini par **ΔT = température de départ − température de retour**. Sa signification dépend de l’état du circuit.

| Situation observée | Ce que montre la mesure |
| --- | --- |
| Démarrage avec la vanne en recirculation | Un ΔT de 1 à 2 °C peut accompagner une montée franche de la température du corps. |
| Première ouverture vers le ballon | L’arrivée d’eau plus froide peut augmenter le ΔT alors que la pente du corps diminue. |
| Ballon déjà chaud | Le ΔT peut diminuer malgré la présence de flammes. |
| Circulateur arrêté | Un ΔT élevé peut accompagner le refroidissement du corps. Il ne suffit pas à prouver un rallumage. |

Le primaire utilise une moyenne glissante pour atténuer les fluctuations. Il estime aussi les pentes en °C/min à partir des extrémités de la fenêtre de mesures brutes. Ces deux calculs répondent à des questions différentes. La moyenne situe le niveau thermique, la pente indique dans quel sens et à quelle vitesse il évolue.

Le retard du filtrage a une conséquence concrète. Avec 17 mesures à 60 °C et une nouvelle mesure à 96 °C, la moyenne des 18 valeurs ne vaut encore que 62 °C. Le script évalue donc aussi le départ brut pour détecter une température critique.

### Départ critique et urgence par ΔT

Depuis B5.4.6.2, le primaire déclenche le mode critique dès **90 °C sur le départ brut** par défaut. Une fois actif, il le maintient à 85 °C et le libère sous 85 °C, sans demander d’arrêt à cette seule condition. La valeur de 95 °C borne le réglage MQTT. L’ancien seuil de 75 °C sur la moyenne a disparu. Le calcul de l’urgence par ΔT reste indépendant.

> [!IMPORTANT]
> Avant la migration HA, écarter les cinq anciennes clés et le réglage de boucle des commandes dynamiques. Une seule clé refusée invalide le lot entier. Le [suivi du primaire](./Documentations/Primary/Suivi_Primary.md) précise les champs à conserver pour les prochains CSV.

### Extinction et reprise

Depuis B5.7.1, le seuil de stagnation par défaut est de **4 °C**. Le moteur d’extinction propose l’arrêt automatique en fonctionnement nominal. Une reprise thermique peut interrompre l’observation ou l’un des quatre paliers. Si l’immunité de démarrage empêche l’arrêt à la fin du dernier palier, la progression est conservée. Le moteur réévalue ensuite les conditions. Une demande d’arrêt acceptée active le verrou d’extinction.

La fermeture progressive de la V3V vise à réduire la contribution du ballon de 500 L à l’inertie du circuit primaire. Le volume total de 700 L ne suffit pas à déterminer la quantité d’eau qui participe aux échanges à chaque palier. Le banc vérifie l’effet d’une reprise de pente imposée à chacun des quatre paliers. La réponse hydraulique à la fermeture reste à mesurer.

### Ce que signifie « en marche »

Le script suit trois informations séparément sur le primaire équipé d’un Shelly 1PM Gen4.

- `isRunning` indique si le moteur de régulation a pris le contrôle.
- `relayObserved` décrit l’état de sortie rapporté par le Shelly.
- `powerDiagnostic` qualifie la puissance électrique absorbée par le circulateur Wilo.

Depuis B5.7.3.1, la détection exige **plus de 5 W**. Une incohérence électrique qualifiée pendant 20 s devient un défaut actif et mémorisé. Un relais fermé à 0 W peut signaler un problème de démarrage. Une consommation mesurée ne garantit pas le débit hydraulique. L’installation ne possède pas de débitmètre.

## Validation et limites actuelles

Le développement s’appuie sur des relevés CSV, des journaux MQTT et un banc logiciel qui simule les mesures, le temps et les appels Shelly. Les observations dans le foyer servent à interpréter les traces. Par exemple, une remontée temporaire de la température du corps peut suivre un regroupement de braises sans annoncer une nouvelle flambée.

### Banc de simulation et revue B5.7.4.3

Le [simulateur Node.js](./simulator/) exécute le primaire du dépôt avec des sondes, des messages MQTT et des réponses RPC simulés. Depuis la racine, lancer `node --test simulator/primary.test.cjs` pour les tests et `node simulator/observations.cjs` pour les cas ouverts.

Le primaire conserve les défauts connus lors d’une perte de lecture. Dès 30 s d’attente d’un acquittement RPC, la télémétrie permet de suivre la sortie du relais et la continuité des observations. La commande reste en attente sans réémission automatique. La tentative simulée et les deux mémoires de défaut survivent à la relance du script et au redémarrage du module lorsque le stockage est intact. Un acquittement en cours d’acquisition est refusé.

Le [suivi de travail du primaire](./Documentations/Primary/Suivi_Primary.md) présente les résultats des [316 tests](https://github.com/nephilim667/Stove-Regulation/actions/runs/51609786619), les diagrammes de gestion des défauts et de réarmement, et la feuille de route Home Assistant.

### Compacteur 0.0.3 et prochaine étape

Le [compacteur](./tools/compact.py) vérifie l’encodage UTF-8 et relève la taille, les fins de ligne et l’empreinte SHA-256 du fichier. La CI vérifie aussi Acorn 8.19.2 sous Node.js 24. Les [essais Windows de B5.8.3.4](./Documentations/Compactor/Suivi_Compactor.md) ont motivé le choix de transmettre la source par `stdin`. La liaison Python–Acorn reste à intégrer.

Sur [e61737e](https://github.com/nephilim667/Stove-Regulation/commit/e61737ea9389400c5a32aa010122f47b3aa84b30), les essais en mémoire donnent 77 944 octets en entrée, 49 042 en L1 et 45 639 en L1 + L2. Les 316 tests passent sur chaque variante sous Node.js. Le chargement sur Shelly, la consommation mémoire et la coordination avec le Watchdog restent à qualifier. Le script historique est toujours en production.

### Reproduire les contrôles du compacteur

Depuis la racine du dépôt, sous PowerShell avec un environnement virtuel Python 3.13 actif, reproduire les contrôles Python du [workflow du compacteur](./.github/workflows/compactor.yml).

```powershell
py -m pip install -r requirements-dev.txt
py -m ruff check .
py -m ruff format --check .
py -m pytest -q tests
```

### Historique de la revue .8

Le [différentiel entre les itérations .7 et .8](https://github.com/nephilim667/Stove-Regulation/compare/2f0eb3965f19601dabfb46e95416504c6772a774...4f0b7520093a61ae7031c3f4d96606b0e2a7e466) ajoute un contrôle dans `updateRelay()`. Lorsque le Shelly signale un défaut dans `relayErrors`, le primaire refuse une nouvelle demande de marche.

Le banc Node.js a exécuté le script du commit `4f0b752` avec des appels Shelly simulés. Il a enregistré les demandes `Switch.Set` sans simuler leur acquittement ni la circulation de l’eau.

| Scénario simulé | Résultat observé |
| --- | --- |
| Défaut `overtemp` connu, démarrage automatique ou demande MQTT de marche ou d’urgence | Aucune commande de marche émise. |
| Défaut `overtemp`, puis échec de `Shelly.GetStatus`, puis urgence MQTT | Une commande de marche est émise. La lecture en échec a remplacé la liste des défauts par `null`. La disparition du défaut reste à confirmer. |
| Première mesure à 96 °C au départ et 94 °C au retour, corps à 47 °C, relais ouvert | Le primaire détecte le départ critique. Aucune commande de marche au premier cycle. |
| Même essai avec un retour à 81 °C | Le primaire demande la marche au premier cycle. |

**La finalité** est de récupérer la chaleur utile de chaque flambée, d’éviter les redémarrages injustifiés et de pouvoir expliquer chaque décision à partir des mesures enregistrées. Les gains énergétiques restent à quantifier sur des périodes comparables.

## Organisation du dépôt

Les scripts dans [src/](./src/) gardent un nom stable. Chaque script indique sa version dans `SCRIPT_VERSION`. Pour retrouver la révision exacte utilisée lors d’un essai, relever aussi le SHA du commit.

| Dossier | Contenu |
| --- | --- |
| [src/](./src/) | Sources commentées du primaire, de la vanne trois voies et du secondaire |
| [simulator/](./simulator/) | Banc Node.js, tests et scénarios exploratoires du primaire |
| [tools/](./tools/) | Compacteur Python en développement et diagnostic des sources |
| [tests/](./tests/) | Tests pytest du compacteur |
| [dist/](./dist/) | Destination prévue pour les scripts compactés et versionnés |
| [Documentations/](./Documentations/) | Édition courante, suivi de travail et figures utilisées |
| [Archives/](./Archives/) | Éditions précédentes et instantanés historiques |
| [.github/workflows/](./.github/workflows/) | Simulation du primaire et validation indépendante du compacteur |

## Suivi des sources

Chaque commit de développement porte le numéro de l’itération. La revue compare deux révisions du code et les simulations utilisent le fichier du commit identifié par son SHA. Les mises à jour documentaires ont leur propre commit. La version des documents évolue indépendamment du numéro d’itération du logiciel.

| Itération du primaire | Commit | Objet de la revue |
| --- | --- | --- |
| B5.3.5.3.10.5.4.6.7 | [2f0eb39](https://github.com/nephilim667/Stove-Regulation/commit/2f0eb3965f19601dabfb46e95416504c6772a774) | Comportement avant le contrôle des défauts Shelly |
| B5.3.5.3.10.5.4.6.8 | [4f0b752](https://github.com/nephilim667/Stove-Regulation/commit/4f0b7520093a61ae7031c3f4d96606b0e2a7e466) | Refus de marche sur défaut connu |
| B5.3.5.3.10.5.4.6.13 | [d141afd](https://github.com/nephilim667/Stove-Regulation/commit/d141afd72c59ab4056b22647e7403a04cc5abc69) | Durée des transactions RPC en attente et détection du dépassement |
| B5.3.5.3.10.5.4.6.18 | [fed5db1](https://github.com/nephilim667/Stove-Regulation/commit/fed5db168cab948e6d05089a2900a3fdc02d07b8) | Continuité temporelle des lectures après dépassement RPC |
| B5.3.5.3.10.5.4.6.21.2 | [7c7b3a4](https://github.com/nephilim667/Stove-Regulation/commit/7c7b3a461e5982102f443f5ea7f8391c13c8b41d) | Mémoire de conformité avant acquittement RPC |
| B5.3.5.3.10.5.4.6.21.3 | [857d6db](https://github.com/nephilim667/Stove-Regulation/commit/857d6db5a74097d6459b7c2492494203528a4ea8) | Réarmement de la tentative simulée après retour stable, sans acquittement automatique des défauts |
| B5.3.5.3.10.5.4.6.22.1 | [cf763b0](https://github.com/nephilim667/Stove-Regulation/commit/cf763b0d9ad957ec4dfd82aeb9e8fdb3428eb4c1) | La tentative consommée reste mémorisée après redémarrage. La période de stabilité repart de zéro. |
| B5.3.5.3.10.5.4.6.22.2 | [a6bb8e5](https://github.com/nephilim667/Stove-Regulation/commit/a6bb8e5ae18970a9e3843b06e3fc89bfe274a3eb) | Le défaut Shelly possède sa propre mémoire et sa propre révision. Chaque famille de défauts exige un acquittement distinct. |
| B5.3.5.3.10.5.4.6.22.3 | [5f9555f](https://github.com/nephilim667/Stove-Regulation/commit/5f9555f03b4568824ea7384532ab4482da410e47) | Les deux acquittements exigent une lecture CURRENT du cycle en cours, associée à la dernière commande. |
| B5.4.1 à B5.4.3 | [ba8af44](https://github.com/nephilim667/Stove-Regulation/commit/ba8af443786a6f3639795382f4fd8150bb3acb3d) | Fin de palier à chaud et deux profils de feu au ralenti. |
| B5.4.4 | [e79206e](https://github.com/nephilim667/Stove-Regulation/commit/e79206e634a785d5bce9cabae85833d6e7d14c5e) | Rallumage, gain thermique, verrou et reprise MQTT. |
| B5.4.5 | [4483347](https://github.com/nephilim667/Stove-Regulation/commit/4483347eeacf3c3a30e94b9302e738a715c5e00e) | Réglage du seuil en cours de stagnation. |
| B5.4.6.1 | [cafc4fb](https://github.com/nephilim667/Stove-Regulation/commit/cafc4fb943326befb810c4622877d0ea5df4b6a9) | Le départ critique seul peut rendre la tentative simulée éligible. |
| B5.4.6.2 | [da2f3aa](https://github.com/nephilim667/Stove-Regulation/commit/da2f3aa0e282fb3355f0913243092bbfd94b8556) | Retrait du seuil lissé à 75 °C. Départ critique brut à 90 °C par défaut. |
| B5.4.6.3 | [f9dac0d](https://github.com/nephilim667/Stove-Regulation/commit/f9dac0d165367f65e1697fceecfb87ebcdabf982) | Hystérésis, configuration MQTT et reprise pendant chacun des quatre paliers. |
| B5.5.1 | [69ada80](https://github.com/nephilim667/Stove-Regulation/commit/69ada804ba0da218ae7162449ced267709bc935f) | Arrêt MQTT accepté, remise à zéro du palier et verrouillage. |
| B5.6.2 | [7f0ff26](https://github.com/nephilim667/Stove-Regulation/commit/7f0ff2698f2b97e47a5bad39779a5172678e27bd) | Contrat de 65 champs avec `body_temp_raw` et `extinction_locked`. |
| B5.7.1 | [af372aa](https://github.com/nephilim667/Stove-Regulation/commit/af372aa9b933a9bcafeebb3b9f071d41a0758622) | Seuil de stagnation par défaut de 4 °C. |
| B5.7.3.1 | [915996a](https://github.com/nephilim667/Stove-Regulation/commit/915996a47a4d9c9a5472a680d8b91d930aa616f6) | Détection de puissance au-dessus de 5 W et confirmation sur 20 s. |
| B5.7.4.2 | [e6d97a4](https://github.com/nephilim667/Stove-Regulation/commit/e6d97a46eafe5cee5dde534b988212886ac27fc5) | Publication de `-1` dans `number:200` pendant toute urgence active. |
| B5.7.4.3 | [37eac47](https://github.com/nephilim667/Stove-Regulation/commit/37eac4787c186d4ab192356b87f03a2ecfacda2b) | Dix tests du signal d’urgence, des superpositions et du retour au palier courant. |

Pour reproduire la revue de l’itération .8, utiliser [Primary v2.1.3.js à cette révision](https://github.com/nephilim667/Stove-Regulation/blob/4f0b7520093a61ae7031c3f4d96606b0e2a7e466/Primary%20v2.1.3.js). Son empreinte SHA-256 est `c0fb29e59d3810f7a3db83d3b38ba923fc5004fefabb880fdf556f1d256991e9`.

## Documentation

[Index des documents](./Documentations/README.md) · [Archives par domaine](./Archives/README.md)

| Domaine | Guide courant | Suivi |
| --- | --- | --- |
| Banc de simulation | [Architecture et flux 0.1.0](./Documentations/Simulator/Simulator_Architecture_et_flux_v0.1.0_FR.pdf) | [Scénarios et limites](./Documentations/Simulator/Suivi_Simulator.md) |
| Compacteur | [Architecture et flux 0.1.1](./Documentations/Compactor/Compactor_Architecture_et_flux_v0.1.1_FR.pdf) | [Conception et mesures](./Documentations/Compactor/Suivi_Compactor.md) |

### Primaire • Édition 0.1.20 du 26 décembre 2026

- [Architecture et flux de décision](./Documentations/Primary/Primary_Architecture_et_flux_v0.1.20_FR.pdf) — 138 pages. Les fiches A50 à A52 détaillent le signal d’urgence, les commandes MQTT et la qualification sur Shelly. Le circuit et la V3V restent en R6 et R7.
- [Cahier mathématique](./Documentations/Primary/Primary_Cahier_mathematique_v0.1.20_FR.pdf) — 62 pages. Les fiches C44 à C46 expliquent le calcul du signal, la calibration électrique et la mémoire JavaScript.

Dans chaque PDF, les pages R1 à R14 présentent la référence B5.7.4.3. Les fiches historiques gardent leur numérotation. Pour la décision C33 sur les 75 °C, lire A47 et C41. Le [suivi de travail](./Documentations/Primary/Suivi_Primary.md) regroupe les diagrammes et le programme des validations terrain.

Les [archives documentaires](./Archives/README.md) regroupent les éditions précédentes par version, avec le contenu de chaque ZIP et son empreinte SHA-256.

Les deux PDF décrivent une révision datée. Les scripts peuvent avoir évolué depuis. Pour signaler une anomalie, indiquer le commit testé, le comportement attendu et la chronologie des mesures. Anonymiser les extraits avant publication.

## Licence

Le code est distribué sous [licence MIT](./LICENSE).
