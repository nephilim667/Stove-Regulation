# Scripts de production

Ce dossier est réservé aux sorties du futur [compacteur Python](../tools/). Aucun fichier de production n’est généré pour le moment.

Le nom prévu reprend le nom du module et la valeur de `SCRIPT_VERSION` dans le fichier source.

| Source | Exemple de sortie |
| --- | --- |
| [Primary.js](../src/Primary.js) | `Primary-v2.1.3.min.js` |
| [V3V.js](../src/V3V.js) | `V3V-v2.1.3.min.js` |
| [Secondary.js](../src/Secondary.js) | `Secondary-v2.1.2.min.js` |

Effectuer les modifications dans [src/](../src/). Les fichiers locaux `*.min.js` de ce dossier sont ignorés par Git. La procédure de publication reste à définir.
