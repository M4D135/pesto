using System.ComponentModel;
using System.Globalization;
using Pesto.Core;

namespace Pesto.Engine;

/// <summary>Explains closed Windows failure codes without ever forwarding Exception.Message or command output.</summary>
public static class DiagnosticFailure
{
    public static PestoDiagnostic FromException(string stage, Exception error, string? computer = null,
        string? taskName = null, string? traceId = null)
    {
        ArgumentNullException.ThrowIfNull(error);
        // Reflection, Task.Wait and the native interop wrappers can wrap the useful native code.
        for (var depth = 0; depth < 8 && error.InnerException is { } inner; depth++)
        {
            if (error is AggregateException aggregate && aggregate.InnerExceptions.Count != 1) break;
            if (error is Win32Exception) break;
            error = inner;
        }
        var value = error is Win32Exception native ? unchecked((uint)native.NativeErrorCode) : unchecked((uint)error.HResult);
        var diagnostic = FromNativeCode(stage, FormatCode(value), computer, taskName, traceId);
        if (error is TimeoutException)
            diagnostic = diagnostic with { Guidance = "Le délai de cette étape a expiré. Vérifiez la disponibilité du poste et l’état de la tâche indiquée ; une absence de réponse ne prouve pas sa fin." };
        return diagnostic;
    }

    public static PestoDiagnostic FromNativeCode(string stage, string? nativeCode, string? computer = null,
        string? taskName = null, string? traceId = null)
    {
        var code = ParseCode(nativeCode);
        var windows = code is { } number && (number & 0xFFFF0000u) == 0x80070000u ? number & 0xFFFFu : code;
        var guidance = windows switch
        {
            5 => "Accès refusé. Vérifiez les droits du compte AD choisi sur le poste cible et sur le service ou partage indiqué par l’étape.",
            1326 => "Windows refuse les identifiants. Vérifiez le compte AD et son format dans Reconnecter Pesto → Autre compte AD.",
            1330 => "Le mot de passe du compte a expiré. Reconnectez Pesto avec un compte AD utilisable.",
            1331 => "Le compte utilisé est désactivé. Choisissez un compte AD autorisé.",
            1385 => "Le type d’ouverture de session demandé n’est pas autorisé pour ce compte sur la cible. Vérifiez la stratégie applicable.",
            1909 => "Le compte est verrouillé. Vérifiez son état dans l’annuaire avant une nouvelle connexion.",
            1314 => "Un privilège Windows requis manque au compte choisi. Vérifiez ses droits sur le poste cible.",
            53 or 67 => "Le chemin réseau ou le partage est introuvable. Vérifiez le nom du poste, sa résolution DNS et l’accès à ADMIN$ si cette étape lit le résultat.",
            64 => "La connexion réseau a été interrompue. Vérifiez le poste et la tâche indiquée avant de préparer une nouvelle opération.",
            1219 => "Windows détecte une connexion à cette cible avec d’autres identifiants. Vérifiez les connexions existantes ; Pesto ne les ferme pas automatiquement.",
            1722 or 1753 => "Le service RPC distant ne répond pas. Vérifiez la disponibilité du poste, le Planificateur de tâches et les règles réseau de gestion des tâches à distance.",
            121 or 1460 => "Le délai réseau a expiré. Vérifiez la disponibilité de la cible et l’état de la tâche ; aucune fin n’est déduite de ce délai.",
            2 or 3 => "Le fichier ou chemin attendu est absent. Vérifiez l’étape et la tâche indiquées ; un résultat absent ne prouve pas une identité correcte.",
            32 or 33 => "Le fichier de preuve est utilisé ou verrouillé. Vérifiez le diagnostic indiqué ; Pesto conserve les contrôles d’accès exclusif.",
            0x80041315 => "Le service Planificateur de tâches n’est pas démarré sur la cible. Vérifiez son état.",
            0x8004130F => "Le Planificateur ne retrouve pas les informations du compte. Vérifiez le compte utilisé pour la connexion distante.",
            _ => GuidanceForStage(stage)
        };
        return new PestoDiagnostic(stage, computer, code is { } found ? FormatCode(found) : null, taskName, traceId, guidance).Bounded();
    }

    public static PestoDiagnostic RemoteReaderExit(long code, string computer, string taskName, string traceId)
    {
        var (stage, guidance) = code switch
        {
            101 => ("windows.identity.system", "Le diagnostic ne s’exécute pas sous SYSTEM. Vérifiez la définition de la tâche indiquée."),
            102 => ("windows.identity.membership", "La cible ne confirme pas son appartenance au domaine AD attendu."),
            103 => ("windows.identity.role", "Le rôle Windows n’est pas celui d’un poste ou serveur membre. Aucun contrôleur de domaine n’est accepté."),
            104 => ("windows.identity.domain", "Le domaine Windows de la cible diffère du domaine configuré dans Pesto. Relisez la cible et la configuration."),
            105 => ("windows.identity.machine", "Le MachineGuid Windows est absent ou invalide sur la cible."),
            106 => ("windows.identity.machine", "Le MachineGuid a changé depuis la preuve initiale. Vérifiez que le nom réseau désigne toujours la même machine."),
            107 => ("windows.identity.activeName", "Le nom Windows actif, le nom WMI ou le nom du processus diffère de la cible attendue. Relisez le poste et vérifiez un éventuel renommage en attente."),
            108 => ("windows.identity.configuredName", "Le nom Windows configuré diffère du nom attendu. Un renommage peut attendre un redémarrage ; vérifiez l’état avant toute nouvelle opération."),
            120 => ("windows.identity.cim", "La cible n’a pas pu lire Win32_ComputerSystem. Vérifiez WMI/CIM local sur ce poste."),
            121 => ("windows.identity.registry", "La cible n’a pas pu lire son identité dans le registre Windows."),
            122 => ("windows.identity.boot", "L’événement Windows de démarrage est absent, illisible ou incohérent. Vérifiez le journal Système et l’horloge de la cible."),
            123 => ("windows.result.write", "La cible n’a pas pu écrire la preuve protégée dans son dossier Windows\\Temp. Vérifiez les droits, l’espace disponible et les journaux de sécurité."),
            124 => ("windows.result.path", "Le dossier Windows\\Temp est absent ou passe par un lien. La preuve reste refusée."),
            125 => ("windows.result.size", "Le résultat du diagnostic dépasse la taille permise. Aucune preuve n’est acceptée."),
            44 => ("windows.identity", "Le diagnostic a refusé son contexte ou l’identité Windows. Relisez la cible, son domaine et ses noms actif/configuré."),
            97 => ("windows.identity", "Le diagnostic n’a pas pu terminer sa lecture Windows. Consultez la tâche indiquée pour isoler l’échec."),
            _ => ("windows.task.result", "Le Planificateur a rendu un code de fin inattendu. Consultez la tâche indiquée ; aucun résultat n’est considéré comme une preuve.")
        };
        return new PestoDiagnostic(stage, computer, code.ToString(CultureInfo.InvariantCulture), taskName, traceId, guidance);
    }

    private static string GuidanceForStage(string stage) => stage switch
    {
        "credentials.explicit" => "Choisissez Reconnecter Pesto → Autre compte AD avec un compte autorisé sur la cible. Le jeton de session seul ne fournit pas les identifiants du diagnostic distant.",
        "ad.module" => "Vérifiez les fichiers du module ActiveDirectory livré avec Pesto et leur intégrité.",
        "ad.before" or "ad.after" => "Relisez l’objet AD par son GUID sur le contrôleur choisi et vérifiez son nom, son OU et ses protections.",
        "windows.result.read" or "windows.result.delete" => "Vérifiez l’accès à ADMIN$ avec le compte AD choisi, ainsi que l’existence et les droits de la preuve temporaire. Pesto ne change pas les droits pour contourner ce refus.",
        "windows.result.validate" => "La preuve reçue ne correspond pas exactement à la demande. Vérifiez la cible, les noms et la référence du diagnostic.",
        "windows.result.save" or "windows.journal" => "Vérifiez l’espace disponible et les droits du dossier local ProgramData\\GP\\V2 sur le poste qui exécute Pesto.",
        "windows.task.delete" => "Le nettoyage de la tâche n’est pas confirmé. Vérifiez son état et sa définition avant une nouvelle préparation.",
        _ => "Vérifiez l’étape, la cible et la tâche indiquées. Conservez la référence du diagnostic pour identifier la tentative ; aucun résultat favorable n’est supposé."
    };

    private static uint? ParseCode(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        if (text.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
            return uint.TryParse(text.AsSpan(2), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var hex) ? hex : null;
        return long.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out var number)
            && number >= int.MinValue && number <= uint.MaxValue ? unchecked((uint)number) : null;
    }

    private static string FormatCode(uint code) => "0x" + code.ToString("X8", CultureInfo.InvariantCulture);
}
