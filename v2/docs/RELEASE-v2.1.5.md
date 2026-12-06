# Pesto 2.1.5 — renommage distant et diagnostics

**Release publiée : [v2.1.5](https://github.com/M4D135/pesto/releases/tag/v2.1.5), le 6 décembre 2026 à 02:44:50, heure de Paris.** Source exacte : [`c6eaad6447b95cac1cc3529bf8cd037321cfb501`](https://github.com/M4D135/pesto/commit/c6eaad6447b95cac1cc3529bf8cd037321cfb501).

La [campagne officielle 47593185890, tentative 1](https://github.com/M4D135/pesto/actions/runs/47593185890/attempts/1) a réussi ses deux jobs `windows-critical` et `publish-release`. Les quatre fichiers publiés ont ensuite été téléchargés et vérifiés indépendamment. Version précédente : [2.1.4](https://github.com/M4D135/pesto/releases/tag/v2.1.4).

## Corrections

- Les refus de renommage distant indiquent maintenant l’étape en échec, le code de retour, le poste, la tâche et la référence du diagnostic. Les écarts d’identité présentent les valeurs attendues et observées, avec un conseil de vérification.
- Le lecteur Windows/AD impose UTF-8 dans les deux sens pour conserver les OU Unicode et écarte les réponses incomplètes, ambiguës ou mal formées. Le bruit de progression PowerShell ne masque plus le résultat de lecture.
- Un échec de nettoyage conserve la cause initiale et ajoute son propre détail. Une fin de tâche ou un nettoyage incertains restent bloquants.
- L’interface distingue une préparation refusée d’une erreur après envoi. Elle demande de lire le diagnostic avant toute nouvelle préparation et ne rejoue aucune opération automatiquement. Les détails sont repliables, accessibles et échappés avant affichage.

Les contrôles d’identité, la confirmation séparée d’un éventuel retrait Entra et la décision de redémarrer restent exigés. Le diagnostic Entra distant utilise toujours une tâche temporaire SYSTEM exécutant `dsregcmd /status`.

## Fichiers publiés et vérifiés

| Fichier | Octets | SHA-256 |
|---|---:|---|
| [Pesto_V2_PRODLIGHT_2.1.5.zip](https://github.com/M4D135/pesto/releases/download/v2.1.5/Pesto_V2_PRODLIGHT_2.1.5.zip) | 50 283 363 | `b2ea89ff7626815c095069de7b58d1e3e8c6ac964e7af0250e23c7973acbdeb0` |
| [Pesto_V2_Windows_evidence_2.1.5.zip](https://github.com/M4D135/pesto/releases/download/v2.1.5/Pesto_V2_Windows_evidence_2.1.5.zip) | 2 112 922 | `c0c3de20c9ab66c7ae6a203961d48d3d41150fced623a2885fa7d55095322516` |
| [release-manifest.json](https://github.com/M4D135/pesto/releases/download/v2.1.5/release-manifest.json) | 2 984 | `a5966bc25b7de31bcddd93ae9284536f6022b016bab4fbfd6c2aecf22259bdfa` |
| [SHA256SUMS](https://github.com/M4D135/pesto/releases/download/v2.1.5/SHA256SUMS) | 285 | `25147d209bde3363d51b77b22693938007457c155407e65293cb8aea2c7a704f` |

SHA-256 de `Pesto.exe` : `634affd21cf14262f8e273a1df3a0729118f4d264d0175e1d013018059ce8ffd`.

Le contrôle après téléchargement recoupe les empreintes GitHub, les sommes publiées, le manifeste de release et la provenance de la campagne. Il vérifie les **129 fichiers du pack**, les **76 fichiers web identiques aux sources Git**, les **6 fichiers Microsoft ActiveDirectory épinglés** et les **165 fichiers de preuves**. Ce contrôle indépendant n’exécute pas à nouveau les binaires Windows.

## Résultats de la campagne officielle

| Contrôle | Résultat |
|---|---|
| Moteur / pont .NET | 767/767 et 17/17 |
| Syntaxe Windows PowerShell 5.1 | 18/18 scripts |
| UTF-8 sous Windows PowerShell 5.1 | 5 contrôles réussis ; 3 cas du lecteur réel avec doubles AD réussis |
| Parcours métier dans le navigateur | 113/113 |
| Pont JS et rendu des refus, sans DOM | 32/32 |
| Contrôles web portables | 183/183 |
| Contrats de publication | 69/69 |
| Démarrage et fermeture de la démonstration depuis le ZIP exact, avec Evergreen | Réussis |
| Vérification du Socle, configuration et saisie native des identifiants | Réussies avec profils isolés |
| Installation entre deux compilations, échec, reprise et retour arrière | Réussis |
| Parcours de maintenance depuis l’interface | Réussis |

Les preuves détaillées sont jointes à la release. Le [rapport du correctif](VALIDATION-RENOMMAGE-DIAGNOSTIC-20261206.md) décrit les défauts établis et les causes possibles du refus initial. La [PR nº 3](https://github.com/M4D135/pesto/pull/3) et sa [campagne 47591019605](https://github.com/M4D135/pesto/actions/runs/47591019605) conservent la validation antérieure au changement de version ; les résultats ci-dessus portent sur la campagne officielle 2.1.5.

## Périmètre et limites

Le pack Windows x64 reste **LIGHT** : `Pesto.exe`, `wad/`, .NET et module ActiveDirectory embarqués, avec Evergreen installé ou le Socle WebView2 externe vérifié. La release conserve `distribution: official`, `qualification: unqualified` et `adQualified: false`.

Les essais automatiques ne qualifient pas un renommage réel dans le domaine, les accès COM/SMB du parc, l’enrôlement Entra ou le démarrage sur le Socle sans Evergreen. La cause exacte de la tentative photographiée reste à établir à partir du diagnostic de ce poste. Les confirmations, les refus d’identité et l’absence de rejeu automatique restent en place.
