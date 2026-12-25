# Suivi du banc de simulation

[Guide 0.1.0](./Simulator_Architecture_et_flux_v0.1.0_FR.pdf) · [Mode d’emploi](../../simulator/README.md) · [Suivi du primaire](../Primary/Suivi_Primary.md)

## 25 décembre 2026 · Référence [e61737e](https://github.com/nephilim667/Stove-Regulation/commit/e61737ea9389400c5a32aa010122f47b3aa84b30)

Le [banc Node.js](../../simulator/primary.cjs) exécute le primaire dans un contexte isolé. Le scénario fournit les mesures et pilote l’horloge. Les assertions portent sur les décisions et les échanges observables.

```mermaid
flowchart TD
 A[État initial et mesures] --> B[Avancer le temps simulé]
 B --> C[Exécuter le primaire]
 C --> D[Observer les commandes et publications]
 D --> E{Autre événement prévu ?}
 E -->|Oui| B
 E -->|Non| F[Vérifier les résultats]
```

## Reproduire un essai

Depuis la racine, isoler d’abord le départ critique à faible delta puis exécuter la suite complète.

```sh
node --test --test-name-pattern="B5[.]7[.]4[.]3" simulator/primary.test.cjs
node --test simulator/primary.test.cjs
```

Le chapitre S12 du guide explique comment construire un cas complet. Dans la [suite de référence](../../simulator/primary.test.cjs), les 316 tests passent. Les séries B5.4 à B5.7 comptent respectivement 28, 10, 8 et 18 tests, en complément des 252 autres.

## Limites et prochaine étape

Un CSV peut déjà contenir des mesures arrondies ou lissées. Le moteur applique encore son propre traitement. Les heures de transition restent donc approximatives. Le banc ne calcule pas la réponse hydraulique à une commande.

Pour le [compacteur](../Compactor/Suivi_Compactor.md), vérifier le chemin et l’empreinte du script chargé avant de rejouer les mêmes scénarios sur chaque variante. L’essai comparatif reste à intégrer à la CI.
