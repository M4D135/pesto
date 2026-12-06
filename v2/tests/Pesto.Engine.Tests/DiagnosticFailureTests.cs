using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text.Json;
using Pesto.Core;

namespace Pesto.Engine.Tests;

internal sealed class DiagnosticFailureTests
{
    [Test]
    public void NativeWin32AndWrappedComErrorsKeepOnlyCodesAndClosedGuidance()
    {
        var cases = new (Exception Error, string Code, string Guidance)[]
        {
            (new Win32Exception(5, "password=do-not-export"), "0x00000005", "Accès refusé"),
            (new AggregateException(new COMException("token=do-not-export", unchecked((int)0x80070005))), "0x80070005", "Accès refusé"),
            (new Win32Exception(1722, "private command"), "0x000006BA", "RPC"),
            (new Win32Exception(1326, "credential=do-not-export"), "0x0000052E", "identifiants"),
            (new COMException("private command", unchecked((int)0x80041315)), "0x80041315", "Planificateur"),
            (new Win32Exception(1219, "password=do-not-export"), "0x000004C3", "d’autres identifiants")
        };
        foreach (var (error, code, guidance) in cases)
        {
            var value = DiagnosticFailure.FromException("windows.task.register", error, "POSTE-TEST", "\\Pesto_WindowsProof_123456789abc", "trace-1");
            Check.Equal(code, value.NativeCode, "Native code kept exactly");
            Check.Contains(guidance, value.Guidance!, "Known failure explained");
            var text = JsonSerializer.Serialize(value);
            Check.False(text.Contains("do-not-export", StringComparison.Ordinal) || text.Contains("private command", StringComparison.Ordinal), "Raw exceptions cannot cross the diagnostic boundary");
        }
    }

    [Test]
    public void NativeCodeParsingDoesNotEchoArbitraryNativePayloads()
    {
        var invalid = DiagnosticFailure.FromNativeCode("windows.result.read", "password=not-a-code");
        Check.Null(invalid.NativeCode, "Non-numeric input dropped");
        Check.False(JsonSerializer.Serialize(invalid).Contains("not-a-code", StringComparison.Ordinal), "Untrusted error code not echoed");
        Check.Equal("0x80070005", DiagnosticFailure.FromNativeCode("ad.before", "-2147024891").NativeCode, "Signed HRESULT retained");
        Check.Null(DiagnosticFailure.FromNativeCode("ad.before", "4294967296").NativeCode, "Overflow rejected");
    }

    [Test]
    public void DetailedDiagnosticIsBoundedWithoutDroppingUnicodeFacts()
    {
        var checks = Enumerable.Range(0, 30).Select(_ => new PestoDiagnosticCheck("OU\u0000", "OU=Équipe été,DC=labo,DC=local", new string('é', 3000))).ToArray();
        var value = new PestoDiagnostic(new string('s', 200), new string('c', 300), Guidance: new string('g', 2000), Checks: checks).Bounded();
        Check.Equal(160, value.Stage.Length, "Stage bounded");
        Check.Equal(253, value.Computer!.Length, "Target bounded");
        Check.Equal(1500, value.Guidance!.Length, "Guidance bounded");
        Check.Equal(16, value.Checks!.Count, "Mismatch count bounded");
        Check.Equal("OU", value.Checks[0].Field, "Control characters removed");
        Check.Equal("OU=Équipe été,DC=labo,DC=local", value.Checks[0].Expected, "Accented OU preserved");
        Check.Equal(2048, value.Checks[0].Observed!.Length, "Observed value bounded");
    }

    [Test]
    public void TargetExitCodesDistinguishIndependentIdentityFailures()
    {
        var names = new HashSet<string>();
        foreach (var code in new long[] { 101, 102, 103, 104, 107, 108, 120, 121, 122, 123, 124, 125 })
        {
            var failure = DiagnosticFailure.RemoteReaderExit(code, "POSTE-TEST", "\\Pesto_WindowsProof_123456789abc", "trace-2");
            Check.Equal(code.ToString(System.Globalization.CultureInfo.InvariantCulture), failure.NativeCode, "Reader code is not confused with an HRESULT");
            Check.True(names.Add(failure.Stage), "Different failed checks have different stages");
            Check.Equal("trace-2", failure.TraceId, "Failure is attributable to its diagnostic");
        }
    }
}
