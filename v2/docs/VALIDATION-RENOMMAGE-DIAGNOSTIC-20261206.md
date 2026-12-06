# Renommage distant : causes visibles et lecteur renforcé

Date : 6 décembre 2026. Base examinée : `f6d839c3d12998ec9d2c4cf062aba4b002656b5f`.

## Problème observé

Le refus « GUID, noms Windows/AD, domaine, OU et rôle non prouvés ensemble » ne permettait pas de savoir si les identités différaient réellement ou si leur lecture avait échoué. Il était produit par `RequireEntraIdentity`, avant la lecture Entra dans la préparation du plan. Ce message seul ne prouve donc ni une panne de `dsregcmd`, ni un retrait Entra, ni une erreur de renommage envoyée à Windows.

Sans les journaux de la tentative sur le poste concerné, la cause environnementale exacte demeure inconnue. Les problèmes de connexion COM/RPC, d’accès à ADMIN$, de compte AD, de module, de lecture AD ou Windows, ainsi qu’un renommage déjà en attente, pouvaient aboutir à ce même refus. Les changements rendent ces situations distinguables sans accepter une preuve incomplète.

## Défauts corrigés

1. **Cause de lecture masquée.** `RequireEntraIdentity` conservait seulement une conclusion globale. Il transmet maintenant le refus précis du lecteur. Quand les lectures aboutissent, il fournit les champs différents avec leurs valeurs attendues et observées : identité Windows, noms actif/configuré, domaine, rôle, GUID/nom/OU AD.
2. **Codes natifs perdus.** Les captures des transports et certaines enveloppes Win32 remplaçaient la cause par un message générique. Le diagnostic conserve désormais l’étape et le code numérique, avec une explication française issue d’une liste fermée. Il ne transmet pas le message de l’exception.
3. **OU Unicode mal décodable.** Le lecteur de preuve configurait le décodage UTF-8 du parent sans imposer l’encodage du processus Windows PowerShell. Il utilise maintenant le bootstrap fixe existant, qui configure UTF-8 dans les deux sens et vérifie l’empreinte du corps transmis. Le processus reste détenu par le Job Object existant. Une OU avec accents ou caractères non latins conserve ainsi sa valeur lors de la comparaison. Le lecteur désactive aussi la progression PowerShell : le premier chargement des modules sous Windows PowerShell 5.1 ne doit pas produire de bruit CLIXML sur le flux d’erreur.
4. **Réponse de lecteur trop permissive.** Une propriété `error` de type inattendu ou répétée pouvait être traitée comme absente. La réponse exige maintenant les seize champs connus, uniques et de type attendu ; une erreur de processus, une date invalide, une sortie trop grande ou une réponse incohérente reste refusée. Les lectures AD seules conservent leurs champs Windows nuls.
5. **Seconde erreur effaçant la première.** Si le nettoyage échoue après un refus de lecture ou d’identité, le résultat conserve la cause initiale et ajoute le détail du nettoyage. Il reste incertain et bloquant.
6. **Détails absents du parcours web.** Le pont transmet un objet `diagnostic` facultatif, borné et sans secrets. Le volet accessible présente l’étape, le code, la cible, la tâche, la référence et les différences utiles. Le parcours distingue explicitement une préparation refusée d’une erreur après envoi.

## Repérer la cause à la prochaine tentative

Dans **Un poste**, ouvrir **Détails du diagnostic** après le refus. Conserver l’étape, le code de retour et la référence de cette tentative. Les hypothèses ci-dessous ne sont pas des conclusions tirées de la capture initiale.

| Étape ou résultat | Ce que le résultat permet de vérifier |
|---|---|
| `credentials.explicit` | Le compte AD explicite de la session est-il disponible ? Une reconnexion avec **Autre compte AD** fournit ce contexte. |
| `ad.module` | Le module ActiveDirectory livré avec cette installation est-il présent et conforme ? |
| `ad.before`, `ad.read`, `ad.after` | Le compte ordinateur peut-il être lu par son GUID sur le DC choisi ? Son nom, son OU ou sa protection ont-ils changé pendant le diagnostic ? |
| `windows.task.register`, `entra.task.register` | La connexion au Planificateur et l’enregistrement de la tâche sont-ils autorisés ? Le code distingue notamment accès refusé, identifiants refusés et indisponibilité RPC. |
| `windows.task.wait`, `entra.task.wait` | La fin de la tâche est-elle confirmée ? Un délai dépassé ne prouve pas sa fin et n’autorise pas son rejeu. |
| `windows.result.read` | Le résultat protégé est-il accessible par ADMIN$ avec le compte choisi ? Vérifier le code : chemin absent, accès refusé, partage indisponible ou fichier verrouillé. |
| `windows.identity.activeName`, `windows.identity.configuredName`, `identity.compare` | Le nom Windows actif, le nom configuré et le compte AD correspondent-ils au plan ? Une différence peut signaler un renommage attendant un redémarrage. |
| `windows.result.validate` | Le résultat correspond-il exactement à la requête et à ses identités attendues ? Une réponse étrangère n’est jamais utilisée pour comparer les identités. |
| `entra.status` | `dsregcmd /status` a-t-il fourni un état AD/Entra interprétable ? Sa sortie brute n’est pas affichée. |
| Étape `*.delete` ou contrôle « Nettoyage après le refus » | La tâche ou le fichier possédé ont-ils été supprimés avec confirmation ? L’absence de confirmation conserve le blocage. |

Exemples de codes Windows reconnus : `5` / `0x80070005` pour un refus d’accès, `1326` pour les identifiants refusés, `53` / `67` pour un chemin réseau ou partage absent, `1219` pour un conflit d’identifiants réseau, `1722` / `1753` pour RPC, `1460` pour un délai dépassé. La présentation hexadécimale d’un code Win32 direct peut être `0x00000005` ; elle reste distincte d’un HRESULT contenant le même code.

Le lecteur SYSTEM Windows utilise des codes de sortie internes, sans les confondre avec des erreurs Win32 :

| Code | Refus ou lecture en échec |
|---|---|
| 101 | Identité SYSTEM |
| 102–104 | Appartenance au domaine, rôle, domaine attendu |
| 105–106 | MachineGuid absent/invalide ou différent de la preuve initiale |
| 107–108 | Noms actifs ou nom configuré différents de ceux attendus |
| 120–122 | Lecture CIM, registre ou démarrage |
| 123–125 | Écriture protégée, chemin du résultat ou taille du résultat |

## Preuves et protections

La lecture distante continue d’utiliser une tâche temporaire SYSTEM, enregistrée au moyen du compte AD explicite. La preuve Windows est liée au nonce, à la requête, à son GUID AD et, si nécessaire, au reçu parent. Elle est récupérée par ADMIN$, validée, enregistrée localement puis supprimée par identité exacte du fichier. Le diagnostic Entra reste une exécution bornée de `dsregcmd /status`.

Les échecs du lecteur Windows produisent aussi, lorsque le dossier local est utilisable, un fichier distinct `*.diagnostic.json` dans `ProgramData\GP\V2\windows-proofs`. Ce document aide à retrouver la tentative ; il n’est ni un reçu de mutation, ni une preuve de réussite, ni un acquittement. Son écriture ne modifie pas les schémas fermés des reçus et tâches. Un échec de sauvegarde du diagnostic ne remplace pas le refus initial.

Les conditions d’identité antérieures demeurent exigées. Le SID SYSTEM est comparé à sa valeur brute exacte. Aucune identité étrangère n’est affichée comme preuve liée au plan. Aucun repli SSO, changement d’ACL, effacement de verrou, rejeu automatique, retrait Entra ou redémarrage supplémentaire n’est ajouté. Le retrait Entra existant garde sa politique, son autorisation liée au plan et son consentement séparé.

## Validation

Validation locale de cette branche, sous Linux avec .NET 10.0.302 :

| Contrôle | Résultat |
|---|---|
| Compilation moteur et pont | 0 avertissement, 0 erreur |
| Suite `Pesto.Engine.Tests` | 767/767 |
| Suite `Pesto.Bridge.Tests` | 17/17 |
| Pont JS et rendu des refus, sans DOM | 32/32 |
| Contrôles web portables | 183/183 |
| Analyse syntaxique des corps PowerShell compilés, PS 7.6.6/Linux | 18 scripts, 0 erreur ; scripts non exécutés |
| Lecteur réel et bootstrap avec doubles AD, PS 7.6.6/Linux | 3/3 : Unicode, erreur module, erreur AD |

Les tests ajoutés couvrent les erreurs de connexion et de partage, les refus d’identité, les noms en attente, la liaison à la requête, le cumul refus/nettoyage, les codes Entra, les réponses malformées, les OU Unicode et l’absence de propagation de messages secrets. Les tests UI vérifient le rendu échappé, les bornes, la conservation de la phase et l’absence de rejeu.

Le validateur Windows `--validate-powershell-utf8` utilise aussi le corps réel du lecteur avec des doubles locaux du module et de l’annuaire : OU Unicode, refus d’import et refus de lecture AD. Il ne contacte aucun domaine. Les scénarios navigateur ajoutés contrôlent le volet au clavier, les largeurs 760/1 440 pixels, les longues OU et les erreurs avant/après envoi.

Les résultats de la CI Windows et les éventuelles limites de l’environnement sont consignés dans la PR. PowerShell 5.1 et les scénarios dans un vrai navigateur ne sont pas exécutables dans cet environnement Linux. Les tests portables et les doubles ne qualifient pas un renommage réel, COM/SMB, les politiques du parc ou l’enrôlement Entra. La capture initiale ne permet pas de trancher entre ces causes ; la prochaine tentative doit être interprétée à partir de son diagnostic précis.
