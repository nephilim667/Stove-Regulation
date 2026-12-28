# Suivi du compacteur

[Guide 0.1.1](./Compactor_Architecture_et_flux_v0.1.1_FR.pdf) · [Banc de simulation](../Simulator/Suivi_Simulator.md) · [Primaire](../Primary/Suivi_Primary.md)

## B5.8.3.4 · Diagnostic Windows du 28 décembre 2026

**Décision pour la version 0.0.4.** Lancer `node analyze.cjs` avec un chemin de fichier stable et envoyer la source UTF-8 en octets par `stdin`. Réserver `stdout` à une réponse JSON unique et `stderr` aux diagnostics. Côté Python, contrôler le délai, le code de sortie, la présence du résultat, sa syntaxe JSON et sa structure.

La [révision fc5ea79](https://github.com/nephilim667/Stove-Regulation/commit/fc5ea7955630612749f127ae24d25b566e1a22a9) reste en **0.0.3**. Python caractérise la source et la [CI](../../.github/workflows/compactor.yml) teste Acorn séparément. La liaison complète reste à écrire. Aucun fichier de production n’est généré.

### Expériences 3.1 et 3.2 · Argument multiligne

Windows, PowerShell, Python 3.13.15, Volta 2.0.2 et Node.js 24.24.0. Le premier essai Acorn 8.19.2 a produit deux flux vides avec un code 0, puis une erreur de décodage JSON. Le symptôme a persisté avec un script multiligne sans Acorn. Les essais réduits comparent la commande `node` résolue via Volta au binaire indiqué par `volta which node`.

| Cas | Argument de `node -e` | Via Volta | Appel direct |
| --- | --- | --- | --- |
| A | Une instruction affichant Hello | 1 ligne, code 0 | 1 ligne, code 0 |
| B | LF initial | Code 9 | 1 ligne, code 0 |
| C | LF final | 1 ligne, code 0 | 1 ligne, code 0 |
| D | LF initial et final | Code 9 | 1 ligne, code 0 |
| E | CRLF initial | Code 9 | 1 ligne, code 0 |
| F | Deux instructions séparées par LF | **1 ligne, code 0** | **2 lignes, code 0** |

En B, D et E, le diagnostic est `node: -e requires an argument`. En F, la sortie est incomplète sans erreur signalée. Ces résultats suggèrent une troncature au premier saut de ligne sur le chemin via Volta. Le mécanisme interne et la différence entre les codes 0 et 9 restent inexpliqués.

### Expérience 3.3 · Écho binaire

**20/20 essais réussis.** Chaque cas a été exécuté via Volta et en appel direct. Trois critères simultanés ont été vérifiés : code 0, égalité octet par octet de la sortie et de l’entrée, flux d’erreur vide.

| Cas | Entrée | Octets |
| --- | --- | ---: |
| A à D | Hello seul, LF initial, final ou aux deux extrémités | 5 / 6 / 6 / 7 |
| E à G | CRLF initial, LF interne, CRLF interne | 7 / 11 / 12 |
| H | Température : 75 °C en UTF-8 | 21 |
| I | Entrée vide | 0 |
| J | 20 000 répétitions de Hello suivi de LF | 120 000 |

Ces essais manuels ne sont pas inclus dans le décompte de la CI. Ils vérifient le transport brut. La prochaine expérience doit tester l’analyse d’un script valide et le rejet d’un script invalide avec un véritable fichier `.cjs`.

<details>
<summary>Reproduire les deux comparaisons sous PowerShell</summary>

Vérifier que `Get-Command node` pointe sur Volta et que `volta which node` désigne le moteur attendu. Le test d’écho ne nécessite pas Acorn.

```powershell
@'
import subprocess

direct = subprocess.check_output(["volta", "which", "node"], text=True, timeout=5).strip()
base = "console.log('Hello');"
scripts = [base, "\n"+base, base+"\n", "\n"+base+"\n", "\r\n"+base, base+"\n"+base]
data = [b"Hello", b"\nHello", b"Hello\n", b"\nHello\n", b"\r\nHello",
        b"Hello\nHello", b"Hello\r\nHello", "Temp\u00e9rature : 75 \u00b0C".encode(),
        b"", b"Hello\n"*20000]

for mode, exe in [("VOLTA", "node"), ("DIRECT", direct)]:
    for case, script in zip("ABCDEF", scripts):
        r = subprocess.run([exe, "-e", script], capture_output=True, encoding="utf-8", timeout=5)
        print(mode, "argument", case, r.returncode, repr(r.stdout), repr(r.stderr))
    for case, payload in zip("ABCDEFGHIJ", data):
        r = subprocess.run([exe, "-e", "process.stdin.pipe(process.stdout);"],
                           input=payload, capture_output=True, timeout=5)
        ok = r.returncode == 0 and r.stdout == payload and r.stderr == b""
        print(mode, "stdin", case, len(payload), len(r.stdout), "PASS" if ok else "FAIL")
'@ | py -
```

</details>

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
