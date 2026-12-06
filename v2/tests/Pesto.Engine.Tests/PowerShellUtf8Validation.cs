using System.Diagnostics;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Pesto.Engine.Live;

namespace Pesto.Engine.Tests;

// Fixed echo plus the compiled read-only receipt body with AD doubles: no credentials, domain access or machine changes.
internal static class PowerShellUtf8Validation
{
    private const string Text = "Équipe été — 東京 € 🧪";
    private const string Input = "{\"text\":\"Équipe été — 東京 € 🧪\"}";
    private const string Script = """
        $ProgressPreference='SilentlyContinue'
        $j=[Console]::In.ReadToEnd()|ConvertFrom-Json
        [Console]::Error.Write('Équipe été — 東京 € 🧪')
        [ordered]@{input=$j.text;source='Équipe été — 東京 € 🧪';major=$PSVersionTable.PSVersion.Major;minor=$PSVersionTable.PSVersion.Minor}|ConvertTo-Json -Compress
        """;

    public static async Task<int> Run()
    {
        if (!OperatingSystem.IsWindows()) return 1;
        Console.OutputEncoding = new System.Text.UTF8Encoding(false);
        try
        {
            var output = await PowerShellTestWorker.Execute(Script, Script, Input);
            using var json = JsonDocument.Parse(output.Stdout);
            Check.Equal(0, output.Code, "Echo fixture exits normally");
            Check.Equal(5, json.RootElement.GetProperty("major").GetInt32(), "Windows PowerShell 5.1");
            Check.Equal(1, json.RootElement.GetProperty("minor").GetInt32(), "Windows PowerShell 5.1");
            Check.Equal(Text, json.RootElement.GetProperty("input").GetString(), "Literal UTF-8 input survives the fixed bootstrap");
            Check.Equal(Text, json.RootElement.GetProperty("source").GetString(), "Compiled Unicode source survives stdout");
            Check.Equal(Text, output.Stderr, "Unicode stderr survives the pipe");
            var rejected = await PowerShellTestWorker.Execute(Script, Script + "\n# changed body", Input);
            Check.Equal(96, rejected.Code, "Changed script refused by its compiled hash");
            Check.Equal("", rejected.Stdout, "Rejected body never executes");
            Check.Equal("", rejected.Stderr, "Rejected body never executes");
            await ValidateReceiptReader();
            Console.WriteLine(JsonSerializer.Serialize(new { success = true, checks = 5, powershell = "5.1", unicodeRoundTrip = true,
                substitutedBodyRejected = true, receiptReaderExecutedWithDoubles = true, receiptReaderCases = 3,
                mutationScriptsExecuted = false, adExecuted = false }));
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("ECHEC transport UTF-8 PS5.1 : " + error.Message);
            return 1;
        }
    }

    private const string ReceiptRequest = """
        {"ModulePath":"module-Équipe","Domain":"example.local","Server":"example.local","Guid":"11111111-1111-1111-1111-111111111111","Local":false,"RemoteComputer":null,"Credential":null}
        """;
    private const string ReceiptDoubles = """
        function Import-Module {
          param($Name,$ErrorAction)
          if($Name -cne 'module-Équipe'){throw 'The UTF-8 request was corrupted.'}
          if($fixtureFault -eq 'module'){throw [ComponentModel.Win32Exception]::new(5,'fixture-secret-not-for-display')}
        }
        function Get-ADComputer {
          param($Identity,$Properties,$Server,$ErrorAction)
          if($fixtureFault -eq 'ad'){throw [ComponentModel.Win32Exception]::new(5,'fixture-secret-not-for-display')}
          [pscustomobject]@{ObjectGUID=[Guid]'11111111-1111-1111-1111-111111111111';Name='P111301PAINF009';ProtectedFromAccidentalDeletion=$false;userAccountControl=4096;
            DistinguishedName='CN=P111301PAINF009,OU=Équipe été,OU=東京,DC=example,DC=local'}
        }
        function Get-CimInstance {throw 'Unexpected Windows access in AD-only fixture.'}
        function Get-ItemProperty {throw 'Unexpected registry access in AD-only fixture.'}
        function Get-WinEvent {throw 'Unexpected event log access in AD-only fixture.'}
        function New-CimSession {throw 'Unexpected remote access in AD-only fixture.'}
        function Test-ComputerSecureChannel {throw 'Unexpected domain access in AD-only fixture.'}
        """;

    private static async Task ValidateReceiptReader()
    {
        foreach (var fault in new[] { "none", "module", "ad" })
        {
            var body = "$fixtureFault='" + fault + "'\n" + ReceiptDoubles + "\n" + PowerShellReceiptEvidence.ConstantScript;
            var output = await PowerShellTestWorker.Execute(body, body, ReceiptRequest, BeginWithAsciiConsole);
            Check.Equal(0, output.Code, "Compiled reader returns its closed result even after a caught native failure");
            Check.Equal("", output.Stderr, "No native exception text is emitted to stderr");
            Check.False(output.Stdout.Contains("fixture-secret-not-for-display", StringComparison.Ordinal), "Native error message never reaches stdout");
            var snapshot = PowerShellReceiptEvidence.ParseReply(output.Code, output.Stdout, "P111301PAINF009");
            if (fault == "none")
            {
                Check.True(snapshot.Error is null, "Compiled reader's AD-only response satisfies its closed JSON contract");
                Check.Equal("OU=Équipe été,OU=東京,DC=example,DC=local", snapshot.AdOu, "Actual receipt reader preserves Unicode OU through both pipes");
                Check.True(snapshot.ActiveName is null && snapshot.MachineId is null && snapshot.DomainRole is null, "No Windows identity was read or invented");
            }
            else
            {
                Check.True(snapshot.Error is not null, "Native fixture failure remains a failed read");
                Check.Equal(fault == "module" ? "ad.module" : "ad.read", snapshot.Diagnostic!.Stage, "Import and AD read failures keep distinct stages");
                Check.Equal("0x00000005", snapshot.Diagnostic.NativeCode, "Closed native access-denied code survives the actual worker");
            }
        }
    }

    private static void BeginWithAsciiConsole(ProcessStartInfo start)
    {
        var index = start.ArgumentList.Count - 1;
        var bootstrap = Encoding.Unicode.GetString(Convert.FromBase64String(start.ArgumentList[index]));
        // The real fixed bootstrap must restore UTF-8 before reading a single request byte. This reproduces
        // an initially incompatible Windows code page without changing any machine/console configuration.
        bootstrap = "[Console]::InputEncoding=[Text.Encoding]::ASCII;[Console]::OutputEncoding=[Text.Encoding]::ASCII;\n" + bootstrap;
        start.ArgumentList[index] = Convert.ToBase64String(Encoding.Unicode.GetBytes(bootstrap));
    }
}

internal static class PowerShellTestWorker
{
    internal static async Task<(int Code, string Stdout, string Stderr, int Pid)> Execute(string pinnedBody,
        string suppliedBody, string input, Action<ProcessStartInfo>? configure = null, int timeoutSeconds = 20)
    {
        var assembly = typeof(PowerShellMutationGateway).Assembly;
        var worker = assembly.GetType("Pesto.Engine.Live.PowerShellFixedWorker", true)!;
        var start = (ProcessStartInfo)worker.GetMethod("StartInfo", BindingFlags.Public | BindingFlags.Static)!.Invoke(null, [pinnedBody])!;
        configure?.Invoke(start);
        using var process = Process.Start(start) ?? throw new InvalidOperationException("PowerShell fixture not started");
        using var job = (IDisposable)assembly.GetType("Pesto.Engine.Live.OwnedMutationJob", true)!
            .GetMethod("Attach", BindingFlags.Public | BindingFlags.Static)!.Invoke(null, [process])!;
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        worker.GetMethod("Send", BindingFlags.Public | BindingFlags.Static)!.Invoke(null, [process, suppliedBody, input]);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(timeoutSeconds));
        await process.WaitForExitAsync(deadline.Token);
        return (process.ExitCode, await stdout, await stderr, process.Id);
    }
}
