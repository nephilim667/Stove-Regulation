# Suivi du compacteur

[Guide 0.1.0](./Compactor_Architecture_et_flux_v0.1.0_FR.pdf) · [Banc de simulation](../Simulator/Suivi_Simulator.md) · [Primaire](../Primary/Suivi_Primary.md)

## B5.8.2 · Conception du 25 décembre 2026

Python gérera les fichiers et les contrôles. Node.js utilisera Acorn pour analyser le JavaScript. L1 réduira les commentaires et les séparateurs en préservant les sauts de ligne nécessaires. L2 retirera les espaces facultatifs. Les identifiants resteront inchangés.

| Essai sur [e61737e](https://github.com/nephilim667/Stove-Regulation/commit/e61737ea9389400c5a32aa010122f47b3aa84b30) | Octets UTF-8 | Tests réussis sous Node.js |
| --- | ---: | ---: |
| Source | 77 944 | 316 |
| L1 | 49 042 | 316 |
| L1 + L2 | 45 639 | 316 |

Ces essais en mémoire conservent les 8 840 unités lexicales et l’arbre syntaxique hors positions. Les chiffres du primaire 0.1.19 précèdent l’ajout d’un point-virgule dans `lockMsg`. Les 27 584 octets du script historique déployé concernent une autre version.

## Contrôles prévus

```mermaid
flowchart TD
 A[Lire la source] --> B[Analyser avec Acorn]
 B --> C[Appliquer L1 puis éventuellement L2]
 C --> D{Unités et arbre identiques ?}
 D -->|Non| E[Interrompre la génération]
 D -->|Oui| F[Rejouer les scénarios]
 F --> G{Tests réussis ?}
 G -->|Non| E
 G -->|Oui| H[Préparer le candidat]
```

## B5.8.3.1 · Première itération proposée

Lire [Primary.js](../../src/Primary.js) depuis Python, vérifier le décodage UTF-8 et afficher le chemin et la taille en octets, sans transformer le fichier. Contrôler le cas d’un fichier absent. En cas d’écart de taille, vérifier la révision et les fins de ligne.

Le compacteur reste à écrire. Aucun fichier de production n’a été généré. La capacité de chargement, la mémoire en fonctionnement et la coexistence avec le Watchdog devront être vérifiées sur Shelly.
