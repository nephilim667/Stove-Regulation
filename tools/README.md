# Outils de préparation des scripts

[compact.py](./compact.py) caractérise les sources. La CI valide également Acorn 8.19.2 sous Node.js 24 dans un job distinct. Le [suivi du compacteur](../Documentations/Compactor/Suivi_Compactor.md) décrit les essais de communication sous Windows et le choix de transmettre les octets par `stdin`.

Le futur outil lira les scripts commentés dans [src/](../src/) et écrira les fichiers versionnés dans [dist/](../dist/). Les sources resteront intactes. Pour le primaire, le banc de simulation devra permettre de comparer les résultats obtenus avec la source et avec le fichier compacté sur les mêmes scénarios.

Les tests actuels s’exécutent directement sur [Primary.js](../src/Primary.js). Voir le [guide du simulateur](../simulator/).
