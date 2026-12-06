using System.Text.Json;
using Pesto.Core;

namespace Pesto.Engine.Live;

public sealed partial class PowerShellMutationGateway
{
    private static NativeReceiptSnapshot UnknownWindows(string reason, PestoDiagnostic? diagnostic = null) =>
        new(null, null, null, null, null, null, null, null, null, null, null, reason) { Diagnostic = diagnostic };

    /// <summary>Same complete baseline for Entra preparation and the eventual confirmed mutation. No command is replayed.</summary>
    private NativeReceiptSnapshot ReadWindowsBaselineForEntra(EntraPreparationRequest request) => ReadBoundWindowsEvidence(
        request.Domain, request.Dc, request.ComputerGuid, request.Computer, request.Computer, request.Computer,
        "entra-" + Guid.NewGuid().ToString("N"), "baseline");

    private NativeReceiptSnapshot ReadBoundWindowsEvidence(string domain, string? dc, string guid, string computer,
        string expectedActive, string expectedConfigured, string receiptId, string purpose,
        string? expectedMachineId = null, string? receiptSha256 = null)
    {
        var stage = "ad.module";
        try
        {
            var module = ResolveAdModulePath();
            if (module is null) return UnknownWindows("Le composant Active Directory vérifié est absent : la lecture d’identité ne peut pas commencer.",
                new PestoDiagnostic(stage, computer, TraceId: receiptId,
                    Guidance: "Vérifiez le composant Active Directory de l’installation Pesto utilisée."));
            stage = "credentials.explicit";
            var payload = (fallbackCredentials as IWindowsCredentialSource)?.CreateProtectedPayload();
            if (computer.Equals(Environment.MachineName, StringComparison.OrdinalIgnoreCase))
                return BindReadDiagnostic(PowerShellReceiptEvidence.Read(domain, dc, guid, true, module, payload), "windows.local", computer, receiptId);
            if (!OperatingSystem.IsWindows() || fallbackCredentials is not IWindowsCredentialSource source)
                return UnknownWindows("Le diagnostic distant nécessite Windows et un compte AD explicitement choisi dans cette session.",
                    new PestoDiagnostic(stage, computer, TraceId: receiptId,
                        Guidance: "Connectez Pesto avec le compte AD autorisé à administrer ce poste. La session Windows intégrée seule ne fournit pas ce compte au diagnostic distant."));
            stage = "windows.request";
            var request = new RemoteWindowsEvidenceRequest(receiptId, computer, domain, dc ?? domain, guid, expectedMachineId,
                receiptSha256, purpose, expectedActive, expectedConfigured);
            RemoteWindowsEvidenceProtocol.ValidateRequest(request);
            stage = "ad.before";
            var before = PowerShellReceiptEvidence.Read(domain, dc, guid, false, module, payload);
            if (RemoteAdBaselineRefusal(before, guid, expectedConfigured, computer, receiptId) is { } initialRefusal) return initialRefusal;
            stage = "credentials.explicit";
            using var credential = source.AcquireForDiagnostic();
            if (credential is null) return UnknownWindows("Le compte AD choisi n’est pas disponible pour le diagnostic distant.",
                new PestoDiagnostic(stage, computer, TraceId: receiptId,
                    Guidance: "Rétablissez la connexion de ce compte dans Pesto. Aucun autre compte ni repli SSO n’est choisi automatiquement."));
            stage = "windows.task";
            var transport = taskTransport as ISystemDiagnosticTaskTransport;
            var owned = false;
            if (transport is null)
            {
                if (taskTransport is not null) return UnknownWindows("Le transport distant ne permet pas le diagnostic SYSTEM.",
                    new PestoDiagnostic(stage, computer, TraceId: receiptId));
                transport = new TaskSchedulerComTransport(); owned = true;
            }
            using var bounded = new BoundedSystemDiagnosticTransport(transport, owned);
            stage = "windows.files.authentication";
            using var resultFiles = new BoundedRemoteWindowsEvidenceFiles(new WindowsRemoteEvidenceFiles(credential), ownsInner: true);
            stage = "windows.task";
            var result = new RemoteWindowsDiagnosticTask(bounded, resultFiles, ReceiptGpRoot(), protectJournal: folder =>
            {
                if (OperatingSystem.IsWindows()) RestrictToSystemAndAdmins(folder);
            }).Read(request, credential);
            if (result.Proof is not { } proof) return UnknownWindows(result.Message,
                result.Diagnostic ?? new PestoDiagnostic(stage, computer, TaskName: result.TaskName, TraceId: receiptId));
            stage = "windows.result";
            var windows = RemoteWindowsEvidenceProtocol.ValidateProof(proof);
            stage = "ad.after";
            var after = PowerShellReceiptEvidence.Read(domain, dc, guid, false, module, payload);
            if (RemoteAdRecheckRefusal(before, after, computer, receiptId) is { } recheckRefusal) return recheckRefusal;
            return after with { BootUtc = windows.BootUtc, MachineId = windows.MachineId, ActiveName = windows.ActiveName,
                ConfiguredName = windows.ConfiguredName, Domain = windows.Domain, PartOfDomain = windows.PartOfDomain,
                SecureChannel = windows.SecureChannel, DomainRole = windows.DomainRole, RemoteProof = proof };
        }
        catch (Exception error)
        {
            return UnknownWindows("La vérification Windows/AD a échoué avant de confirmer l’identité du poste.",
                DiagnosticFailure.FromException(stage, error, computer, traceId: receiptId));
        }
    }

    private static NativeReceiptSnapshot BindReadDiagnostic(NativeReceiptSnapshot snapshot, string stage, string computer, string traceId)
    {
        if (snapshot.Error is null) return snapshot;
        return snapshot with { Diagnostic = (snapshot.Diagnostic ?? new PestoDiagnostic(stage)) with { Computer = computer, TraceId = traceId } };
    }

    internal static NativeReceiptSnapshot? RemoteAdBaselineRefusal(NativeReceiptSnapshot before, string guid,
        string expectedName, string computer, string traceId)
    {
        if (before.Error is not null)
            return BindReadDiagnostic(before with { Error = "Lecture AD initiale : " + before.Error }, "ad.before", computer, traceId);
        var checks = new List<PestoDiagnosticCheck>();
        if (before.DomainController != false) checks.Add(new("Contrôleur de domaine", "Non", IdentityFlag(before.DomainController)));
        if (before.AdProtected is null) checks.Add(new("Protection du compte AD", "Valeur lue (oui ou non)", null));
        if (before.AdOu is null) checks.Add(new("OU du compte AD", "OU lue dans l’annuaire", null));
        if (!RemoteWindowsEvidenceProtocol.Same(before.AdGuid, guid)) checks.Add(new("GUID du compte AD", guid, before.AdGuid));
        if (!RemoteWindowsEvidenceProtocol.Same(before.AdName, expectedName)) checks.Add(new("Nom du compte AD", expectedName, before.AdName));
        return checks.Count == 0 ? null : before with
        {
            Error = "L’identité AD initiale n’est pas confirmée ; le diagnostic Windows distant n’a pas été lancé.",
            Diagnostic = new("ad.before", computer, TraceId: traceId, Checks: checks,
                Guidance: "Vérifiez le compte ordinateur, son OU et ses droits de lecture dans l’annuaire, puis actualisez le poste.")
        };
    }

    internal static NativeReceiptSnapshot? RemoteAdRecheckRefusal(NativeReceiptSnapshot before, NativeReceiptSnapshot after,
        string computer, string traceId)
    {
        if (after.Error is not null)
            return BindReadDiagnostic(after with { Error = "Relecture AD après le diagnostic Windows : " + after.Error }, "ad.after", computer, traceId);
        var checks = new List<PestoDiagnosticCheck>();
        if (after.DomainController != false) checks.Add(new("Contrôleur de domaine", "Non", IdentityFlag(after.DomainController)));
        if (after.AdProtected != before.AdProtected) checks.Add(new("Protection du compte AD", IdentityFlag(before.AdProtected), IdentityFlag(after.AdProtected)));
        if (!RemoteWindowsEvidenceProtocol.Same(after.AdGuid, before.AdGuid)) checks.Add(new("GUID du compte AD", before.AdGuid, after.AdGuid));
        if (!RemoteWindowsEvidenceProtocol.Same(after.AdName, before.AdName)) checks.Add(new("Nom du compte AD", before.AdName, after.AdName));
        if (!RemoteWindowsEvidenceProtocol.Same(after.AdOu, before.AdOu)) checks.Add(new("OU du compte AD", before.AdOu, after.AdOu));
        return checks.Count == 0 ? null : after with
        {
            Error = "L’identité AD, l’OU ou la protection ont changé pendant le diagnostic Windows ; le plan reste bloqué.",
            Diagnostic = new("ad.after", computer, TraceId: traceId, Checks: checks,
                Guidance: "Vérifiez les changements intervenus sur le compte ordinateur, puis préparez un nouveau plan après actualisation.")
        };
    }

    private NativeReceiptSnapshot ReadMutationBaseline(MutationRequest request, string module, ProtectedWindowsCredential? credential, bool local)
    {
        if (!local && request.Kind is ("rename" or "renameMove"))
            return ReadBoundWindowsEvidence(request.Domain, request.Dc, request.ComputerGuid!, request.Computer,
                request.Computer, request.Computer, request.ReceiptId, "baseline");
        if (!local && request.Continuation is { } parent)
        {
            using var document = JsonDocument.Parse(ReadReceiptBytes(ReceiptPath(parent.ParentReceiptId)));
            if (!ReceiptWindowsEvidence.RemoteBaselineMatches(document.RootElement)) return UnknownWindows("Baseline distante du parent absente ou invalide.");
            return ReadBoundWindowsEvidence(request.Domain, request.Dc, request.ComputerGuid!, request.Computer,
                request.Computer, request.Computer, request.ReceiptId, "continuation", SavedText(document.RootElement, "MachineId"), parent.ParentReceiptSha256);
        }
        return PowerShellReceiptEvidence.Read(request.Domain, request.Dc, request.ComputerGuid, local, module, credential);
    }
}
