using System.Text.Json;
using System.Text.Json.Nodes;
using Pesto.Core;
using Pesto.Engine.Live;

namespace Pesto.Engine.Tests;

internal sealed class EntraIdentityDiagnosticTests
{
    private const string Computer = "P111301PAINF009";
    private const string Machine = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    private const string Guid = "11111111-1111-1111-1111-111111111111";
    private const string Ou = "OU=Équipe été,OU=SITES,DC=example,DC=local";
    private static EntraPreparationRequest Request => new("rename", Computer, Guid, "P111301PAINF010", "example.local", null, Ou, new string('a', 64));
    private static NativeReceiptSnapshot Valid => new(DateTimeOffset.UtcNow.AddHours(-1), Machine, Computer, Computer,
        "example.local", true, true, Guid, Computer, Ou, false, null, false, 1);

    private static PestoException Refusal(NativeReceiptSnapshot value)
    {
        try { PowerShellMutationGateway.RequireEntraIdentity(Request, value); }
        catch (PestoException error) { Check.Equal("entra.identity", error.Code, "identity refusal code retained"); return error; }
        throw new TestFailureException("An unproved identity must remain refused.");
    }

    [Test]
    public void ReadFailureKeepsItsCauseAndMetadataInsteadOfInventingIdentityMismatches()
    {
        const string reason = "Lecture du résultat ADMIN$ impossible.";
        var diagnostic = new PestoDiagnostic("windows.files.read", Computer, "0x80070005", "\\Pesto_WindowsProof_123456789abc", "entra-test",
            "Vérifiez les droits de lecture du compte AD.");
        var error = Refusal(Valid with { Error = reason, Diagnostic = diagnostic });
        Check.Contains(reason, error.Message, "specific read failure reaches the operator");
        Check.False(error.Message.Contains("prouvés ensemble", StringComparison.Ordinal), "generic cause is gone");
        Check.Equal(diagnostic.Stage, error.Diagnostic!.Stage, "native stage preserved");
        Check.Equal(diagnostic.NativeCode, error.Diagnostic.NativeCode, "native code preserved");
        Check.Equal(diagnostic.TaskName, error.Diagnostic.TaskName, "task reference preserved");
        Check.Equal(diagnostic.TraceId, error.Diagnostic.TraceId, "trace reference preserved");
        Check.True(error.Diagnostic!.Checks is null, "a failed read does not invent ten different identities");
    }

    [Test]
    public void EveryOriginalIdentityConditionStillBlocksAndNamesItsFailedField()
    {
        var cases = new (string Field, NativeReceiptSnapshot Snapshot)[]
        {
            ("Identifiant Windows (MachineGuid)", Valid with { MachineId = "00000000-0000-0000-0000-000000000000" }),
            ("Contrôleur de domaine", Valid with { DomainController = null }),
            ("Rôle Windows (DomainRole)", Valid with { DomainRole = 4 }),
            ("Membre d’un domaine AD", Valid with { PartOfDomain = false }),
            ("Domaine Windows", Valid with { Domain = "different.local" }),
            ("Nom Windows actif", Valid with { ActiveName = "ANCIEN-NOM" }),
            ("Nom Windows configuré", Valid with { ConfiguredName = "NOUVEAU-NOM" }),
            ("GUID du compte AD", Valid with { AdGuid = "22222222-2222-2222-2222-222222222222" }),
            ("Nom du compte AD", Valid with { AdName = "AUTRE-POSTE" }),
            ("OU du compte AD", Valid with { AdOu = "OU=Autre,DC=example,DC=local" })
        };
        foreach (var test in cases)
        {
            var error = Refusal(test.Snapshot);
            Check.Equal("identity.compare", error.Diagnostic!.Stage, "comparison stage retained");
            Check.Equal(1, error.Diagnostic.Checks!.Count, "only the actually failed field appears");
            Check.Equal(test.Field, error.Diagnostic.Checks.Single().Field, "precise field displayed");
        }
    }

    [Test]
    public void AllMissingFieldsAreReportedAndPendingNameKeepsItsRestartExplanation()
    {
        var unknown = new NativeReceiptSnapshot(null, null, null, null, null, null, null, null, null, null, null, null);
        var error = Refusal(unknown);
        Check.Equal(10, error.Diagnostic!.Checks!.Count, "all original identity requirements remain present");
        Check.True(error.Diagnostic.Checks.All(check => check.Observed is null), "unread values stay absent");
        var pending = Refusal(Valid with { ConfiguredName = Request.NewName });
        Check.Contains("redémarrage", pending.Diagnostic!.Guidance!, "active/configured name difference explained");
        Check.Contains("ne redémarre pas", pending.Diagnostic.Guidance!, "no automatic restart claimed");
    }

    [Test]
    public void CompleteIdentityStillAllowsWorkstationsAndMemberServersWithCaseInsensitiveNames()
    {
        PowerShellMutationGateway.RequireEntraIdentity(Request, Valid);
        PowerShellMutationGateway.RequireEntraIdentity(Request, Valid with
        {
            DomainRole = 3, ActiveName = Computer.ToLowerInvariant(), ConfiguredName = Computer.ToLowerInvariant(),
            AdName = Computer.ToLowerInvariant(), Domain = "EXAMPLE.LOCAL", AdOu = Ou.ToUpperInvariant(), MachineId = Machine.ToUpperInvariant()
        });
    }

    [Test]
    public void InitialAdReadFailureAndIncompletePropertiesRemainDistinct()
    {
        var detail = new PestoDiagnostic("ad.read", NativeCode: "0x80070005", Guidance: "Vérifiez les droits AD.");
        var failed = PowerShellMutationGateway.RemoteAdBaselineRefusal(Valid with { Error = "Lecture du compte AD refusée.", Diagnostic = detail },
            Guid, Computer, Computer, "entra-before")!;
        Check.Contains("Lecture AD initiale", failed.Error!, "which read failed is explicit");
        Check.Contains("Lecture du compte AD refusée", failed.Error!, "original fixed cause retained");
        Check.Equal("ad.read", failed.Diagnostic!.Stage, "more precise native stage kept");
        Check.Equal("entra-before", failed.Diagnostic.TraceId, "trace bound to current preparation");
        Check.Equal(Computer, failed.Diagnostic.Computer, "target bound to current preparation");
        var missing = PowerShellMutationGateway.RemoteAdBaselineRefusal(Valid with
        {
            DomainController = true, AdProtected = null, AdOu = null, AdGuid = null, AdName = "AUTRE-POSTE"
        }, Guid, Computer, Computer, "entra-before")!;
        Check.Equal("ad.before", missing.Diagnostic!.Stage, "initial AD comparison stage");
        Check.Equal(5, missing.Diagnostic.Checks!.Count, "all five required AD facts retained");
        Check.True(PowerShellMutationGateway.RemoteAdBaselineRefusal(Valid, Guid, Computer, Computer, "entra-ok") is null, "unchanged AD baseline accepted");
    }

    [Test]
    public void AdChangesDuringTheRemoteReadKeepEveryDifferenceAndNeverPass()
    {
        var changed = Valid with { DomainController = true, AdProtected = true, AdGuid = Machine, AdName = "AUTRE-POSTE", AdOu = "OU=Autre" };
        var failure = PowerShellMutationGateway.RemoteAdRecheckRefusal(Valid, changed, Computer, "entra-after")!;
        Check.Equal("ad.after", failure.Diagnostic!.Stage, "post-diagnostic AD recheck stage");
        Check.Equal(5, failure.Diagnostic.Checks!.Count, "all changed AD values retained");
        var ou = failure.Diagnostic.Checks.Single(check => check.Field == "OU du compte AD");
        Check.Equal(Ou, ou.Expected, "original OU reported");
        Check.Equal("OU=Autre", ou.Observed, "changed OU reported");
        Check.True(PowerShellMutationGateway.RemoteAdRecheckRefusal(Valid, Valid, Computer, "entra-ok") is null, "stable AD identity still accepted");
        var readFailure = PowerShellMutationGateway.RemoteAdRecheckRefusal(Valid, Valid with { Error = "Annuaire indisponible." }, Computer, "entra-after")!;
        Check.Contains("Relecture AD", readFailure.Error!, "a failed second read is not reported as an actual changed object");
        Check.True(readFailure.Diagnostic!.Checks is null, "no invented changes on failed read");
    }

    private static string SuccessJson() => JsonSerializer.Serialize(new
    {
        bootUtc = Valid.BootUtc, machineId = Machine, activeName = Computer, configuredName = Computer, domain = "example.local",
        partOfDomain = true, secureChannel = true, adGuid = Guid, adName = Computer, adOu = Ou, adProtected = false,
        domainController = false, domainRole = 1, error = (string?)null, errorStage = (string?)null, errorCode = (string?)null
    });

    [Test]
    public void ReceiptReplyKeepsUnicodeOuAndPassesTheUnchangedIdentityGuard()
    {
        var snapshot = PowerShellReceiptEvidence.ParseReply(0, SuccessJson(), Computer);
        Check.True(snapshot.Error is null, "valid reader output accepted");
        Check.Equal(Ou, snapshot.AdOu, "accented OU retained exactly");
        PowerShellMutationGateway.RequireEntraIdentity(Request, snapshot);
    }

    [Test]
    public void ReceiptReplyNeverExposesNativeErrorTextOrUnknownStageContent()
    {
        const string secret = "fixture-password-never-display";
        var reply = JsonNode.Parse(SuccessJson())!.AsObject();
        reply["error"] = "Native error includes " + secret; reply["errorStage"] = "ad.read"; reply["errorCode"] = "0x80070005";
        var snapshot = PowerShellReceiptEvidence.ParseReply(0, reply.ToJsonString(), Computer);
        Check.Contains("Active Directory", snapshot.Error!, "closed stage-specific explanation");
        Check.Equal("ad.read", snapshot.Diagnostic!.Stage, "recognized stage preserved");
        Check.False(JsonSerializer.Serialize(snapshot).Contains(secret, StringComparison.Ordinal), "raw exception message never crosses boundary");
        reply["errorStage"] = secret; reply["errorCode"] = secret;
        var altered = PowerShellReceiptEvidence.ParseReply(0, reply.ToJsonString(), Computer);
        Check.Equal("windows.reply", altered.Diagnostic!.Stage, "unknown stage replaced by closed fallback");
        Check.False(JsonSerializer.Serialize(altered).Contains(secret, StringComparison.Ordinal), "unknown stage and nonnumeric native code not exposed");
    }

    [Test]
    public void FailedProcessAndMalformedOutputCannotBecomeAValidIdentity()
    {
        var failed = PowerShellReceiptEvidence.ParseReply(5, SuccessJson(), Computer);
        Check.True(failed.Error is not null, "nonzero process exit rejects even valid-looking JSON");
        _ = Refusal(failed);
        foreach (var json in new[] { "", "{", "[]", "null", new string('x', 65537) })
        {
            var invalid = PowerShellReceiptEvidence.ParseReply(0, json, Computer);
            Check.True(invalid.Error is not null, "missing, malformed or oversized output refused");
            _ = Refusal(invalid);
        }
    }

    [Test]
    public void WrongErrorTypeAndDuplicateFieldsCannotAuthorizeOtherwiseValidIdentity()
    {
        var malformed = new List<string>();
        foreach (var replacement in new[] { "false", "0", "[]", "{}" })
        {
            var reply = JsonNode.Parse(SuccessJson())!.AsObject(); reply["error"] = JsonNode.Parse(replacement);
            malformed.Add(reply.ToJsonString());
        }
        var missing = JsonNode.Parse(SuccessJson())!.AsObject(); _ = missing.Remove("error"); malformed.Add(missing.ToJsonString());
        var contradictory = JsonNode.Parse(SuccessJson())!.AsObject(); contradictory["errorCode"] = "5"; malformed.Add(contradictory.ToJsonString());
        malformed.Add(SuccessJson()[..^1] + ",\"error\":null}");
        malformed.Add(SuccessJson()[..^1] + ",\"adGuid\":\"" + Guid + "\"}");
        malformed.Add(SuccessJson()[..^1] + ",\"unexpected\":null}");
        foreach (var json in malformed)
        {
            var snapshot = PowerShellReceiptEvidence.ParseReply(0, json, Computer);
            Check.True(snapshot.Error is not null, "malformed response is an explicit read failure");
            Check.Equal("windows.reply", snapshot.Diagnostic!.Stage, "closed format diagnostic");
            _ = Refusal(snapshot);
        }
    }

    [Test]
    public void AdOnlyReaderResponseKeepsUnknownWindowsFieldsNullable()
    {
        var reply = JsonNode.Parse(SuccessJson())!.AsObject();
        foreach (var name in new[] { "bootUtc", "machineId", "activeName", "configuredName", "domain", "partOfDomain", "secureChannel", "domainRole" }) reply[name] = null;
        var snapshot = PowerShellReceiptEvidence.ParseReply(0, reply.ToJsonString(), Computer);
        Check.True(snapshot.Error is null, "AD-only response matches the reader contract");
        Check.True(snapshot.ActiveName is null && snapshot.MachineId is null && snapshot.DomainRole is null, "unknown Windows facts stay unknown");
        Check.True(PowerShellMutationGateway.RemoteAdBaselineRefusal(snapshot, Guid, Computer, Computer, "entra-before") is null,
            "complete AD-only facts remain usable by the initial AD guard");
        _ = Refusal(snapshot); // These AD facts alone still cannot authorize a Windows/Entra operation.
    }

    private static PestoException StatusRefusal(Func<string> read)
    {
        try { _ = read(); }
        catch (PestoException error) { Check.Equal("entra.unknown", error.Code, "unknown status remains refused"); return error; }
        throw new TestFailureException("An unproved Entra status must remain refused.");
    }

    [Test]
    public void LocalEntraStatusKeepsExitCodeAndNeverExposesCommandOutput()
    {
        const string adOnly = "AzureAdJoined : NO\r\nDomainJoined : YES\r\n";
        Check.Equal("adOnly", PowerShellMutationGateway.RequireEntraStatusOutput(0, adOnly, Computer, "entra-status"), "AD-only observation still accepted");
        Check.Equal("hybrid", PowerShellMutationGateway.RequireEntraStatusOutput(0, adOnly.Replace("NO", "YES", StringComparison.Ordinal), Computer, "entra-status"), "hybrid observation still accepted");
        var failed = StatusRefusal(() => PowerShellMutationGateway.RequireEntraStatusOutput(5, adOnly, Computer, "entra-status"));
        Check.Equal("0x00000005", failed.Diagnostic!.NativeCode, "native failure code kept");
        const string secret = "fixture-token-never-display";
        foreach (var output in new[] { secret, "AzureAdJoined : YES\nDomainJoined : NO\n" + secret,
            "AzureAdJoined : YES\nAzureAdJoined : NO\nDomainJoined : YES\n" + secret })
        {
            var refused = StatusRefusal(() => PowerShellMutationGateway.RequireEntraStatusOutput(0, output, Computer, "entra-status"));
            Check.False((refused.Message + JsonSerializer.Serialize(refused.Diagnostic)).Contains(secret, StringComparison.Ordinal), "status output never exposed");
            Check.Contains("DomainJoined=YES", refused.Diagnostic!.Guidance!, "AD prerequisite explained");
        }
    }

    [Test]
    public void RemoteEntraFailureKeepsNativeDiagnosticAndUncertaintyStillBlocks()
    {
        var detail = new PestoDiagnostic("entra.status.task", Computer, "0x800706BA", "\\Pesto_EntraStatus_123456789abc", "entra-status");
        var result = new EntraDiagnosticResult(false, "Le Planificateur distant ne répond pas.", detail.TaskName!, null, true, detail);
        var error = StatusRefusal(() => PowerShellMutationGateway.RequireEntraDiagnosticResult(result, Computer, "entra-status"));
        Check.Equal(result.Message, error.Message, "specific task failure retained");
        Check.Equal(detail.NativeCode, error.Diagnostic!.NativeCode, "native RPC code retained");
        Check.Equal(detail.TaskName, error.Diagnostic.TaskName, "task name retained");
        Check.Equal(detail.TraceId, error.Diagnostic.TraceId, "trace retained");
        foreach (var code in new[] { 0, 43 })
        {
            _ = StatusRefusal(() => PowerShellMutationGateway.RequireEntraDiagnosticResult(result with { ResultCode = code }, Computer, "entra-status"));
            Check.Equal(code == 0 ? "adOnly" : "hybrid", PowerShellMutationGateway.RequireEntraDiagnosticResult(result with
                { ResultCode = code, TaskStateUncertain = false }, Computer, "entra-status"), "only a completed known observation succeeds");
        }
    }
}
