using System.Text.Json;
using Pesto.Core;

namespace Pesto.Bridge.Tests;

internal sealed class DiagnosticBridgeTests
{
    private sealed class Backend(Exception failure) : IPestoBackend
    {
        public Task<object?> InvokeAsync(string operation, JsonElement args, CancellationToken cancellationToken = default) => Task.FromException<object?>(failure);
    }

    [Test]
    public async Task OperationalDiagnosticCrossesTheBridgeWithOnlyBoundedPublicFacts()
    {
        var diagnostic = new PestoDiagnostic("windows.result.read", "POSTE-TEST", "0x80070005", "\\Pesto_WindowsProof_123456789abc", "trace-1",
            "Vérifiez les droits du compte choisi.", [new("OU", "OU=Équipe", "OU=Autre")]);
        var dispatcher = new BridgeDispatcher(new Backend(new PestoException("entra.identity", "Lecture refusée.", diagnostic)));
        var response = await dispatcher.DispatchAsync("{\"id\":\"diag-1\",\"op\":\"session.info\",\"args\":{}}");
        using var document = JsonDocument.Parse(response);
        var error = document.RootElement.GetProperty("error");
        Check.Equal("entra.identity", error.GetProperty("code").GetString(), "Existing error code preserved");
        var detail = error.GetProperty("diagnostic");
        Check.Equal("windows.result.read", detail.GetProperty("stage").GetString(), "Stage delivered");
        Check.Equal("0x80070005", detail.GetProperty("nativeCode").GetString(), "Native code delivered");
        Check.Equal("OU=Équipe", detail.GetProperty("checks")[0].GetProperty("expected").GetString(), "Unicode check delivered");
        Check.True(!response.Contains("stack", StringComparison.OrdinalIgnoreCase), "No stack trace serialized");
    }

    [Test]
    public async Task UnexpectedExceptionsStillNeverRevealPrivateDetails()
    {
        var dispatcher = new BridgeDispatcher(new Backend(new InvalidOperationException("password=private-sentinel")));
        var response = await dispatcher.DispatchAsync("{\"id\":\"diag-2\",\"op\":\"session.info\",\"args\":{}}");
        using var document = JsonDocument.Parse(response);
        Check.Equal("operation.failed", document.RootElement.GetProperty("error").GetProperty("code").GetString(), "Unknown failure still closed");
        Check.True(!response.Contains("private-sentinel", StringComparison.Ordinal), "Raw exception text remains private");
        Check.True(!document.RootElement.GetProperty("error").TryGetProperty("diagnostic", out _), "No diagnostic invented for an arbitrary failure");
    }
}
