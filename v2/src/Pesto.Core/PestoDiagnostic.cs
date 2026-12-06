namespace Pesto.Core;

/// <summary>Allowlisted operational facts, never an exception dump, command line or credential.</summary>
public sealed record PestoDiagnostic(string Stage, string? Computer = null, string? NativeCode = null,
    string? TaskName = null, string? TraceId = null, string? Guidance = null,
    IReadOnlyList<PestoDiagnosticCheck>? Checks = null)
{
    /// <summary>Bound the native-to-UI/log payload independently of the web renderer.</summary>
    public PestoDiagnostic Bounded() => new(Text(Stage, 160) ?? "diagnostic", Text(Computer, 253),
        Text(NativeCode, 64), Text(TaskName, 260), Text(TraceId, 128), Text(Guidance, 1500),
        Checks?.Where(check => check is not null).Take(16).Select(check => new PestoDiagnosticCheck(Text(check.Field, 160) ?? "Contrôle",
            Text(check.Expected, 2048), Text(check.Observed, 2048))).ToArray());

    private static string? Text(string? value, int maximum)
    {
        if (value is null) return null;
        return new string(value.Where(c => !char.IsControl(c)).Take(maximum).ToArray());
    }
}

public sealed record PestoDiagnosticCheck(string Field, string? Expected, string? Observed);
