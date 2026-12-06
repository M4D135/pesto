# Pesto 2.1.5 — renommage distant et diagnostics

Date de préparation : 6 décembre 2026.

**Statut : version préparée, publication à venir.** La dernière release publiée reste la [2.1.4](https://github.com/M4D135/pesto/releases/tag/v2.1.4). Cette note ne constitue pas une preuve de livraison du pack 2.1.5.

## Corrections

- Les refus de renommage distant indiquent maintenant l’étape en échec, le code de retour, le poste, la tâche et la référence du diagnostic. Les écarts d’identité présentent les valeurs attendues et observées, avec un conseil de vérification.
- Le lecteur Windows/AD impose UTF-8 dans les deux sens pour conserver les OU Unicode et écarte les réponses incomplètes, ambiguës ou mal formées. Le bruit de progression PowerShell ne masque plus le résultat de lecture.
- Un échec de nettoyage conserve la cause initiale et ajoute son propre détail. Une fin de tâche ou un nettoyage incertains restent bloquants.
- L’interface distingue une préparation refusée d’une erreur après envoi. Elle demande de lire le diagnostic avant toute nouvelle préparation et ne rejoue aucune opération automatiquement. Les détails sont repliables, accessibles et échappés avant affichage.

Les contrôles d’identité, la confirmation séparée d’un éventuel retrait Entra et la décision de redémarrer restent exigés. Le diagnostic Entra distant utilise toujours une tâche temporaire SYSTEM exécutant `dsregcmd /status`.

## Preuves disponibles

Le correctif est présenté dans la [PR nº 3](https://github.com/M4D135/pesto/pull/3), tête [da40f68dd434040e7927219653b3f0aebb90ba10](https://github.com/M4D135/pesto/commit/da40f68dd434040e7927219653b3f0aebb90ba10). La [campagne de PR 47591019605](https://github.com/M4D135/pesto/actions/runs/47591019605) a réussi sur son commit de fusion de test `73d4947cb24668be16094392a09d0e041b08e974`.

Le [rapport du correctif](VALIDATION-RENOMMAGE-DIAGNOSTIC-20261206.md) décrit les défauts établis, les causes possibles du refus initial, les tests locaux et leurs limites. La modification du numéro de version intervient après cette campagne : ses preuves ne remplacent pas la compilation et les contrôles du futur binaire 2.1.5.

## Publication à venir

Le livrable prévu est le pack Windows x64 LIGHT `Pesto_V2_PRODLIGHT_2.1.5.zip`, accompagné des preuves Windows, de `release-manifest.json` et de `SHA256SUMS`. La campagne officielle devra contrôler le commit exact de publication et les archives qui seront livrées. Les liens de téléchargement et les empreintes seront consignés après cette publication et leur vérification.

Les essais automatiques ne qualifient pas un renommage réel dans le domaine, les accès COM/SMB du parc ou l’enrôlement Entra. La cause exacte de la tentative photographiée reste à établir à partir du diagnostic de ce poste.
