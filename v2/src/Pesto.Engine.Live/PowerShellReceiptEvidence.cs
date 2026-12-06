using System.Diagnostics;
using System.Text.Json;
using Pesto.Core;

namespace Pesto.Engine.Live;

internal sealed record NativeReceiptSnapshot(
    DateTimeOffset? BootUtc, string? MachineId, string? ActiveName, string? ConfiguredName, string? Domain,
    bool? PartOfDomain, bool? SecureChannel, string? AdGuid, string? AdName, string? AdOu, bool? AdProtected, string? Error, bool? DomainController = null, int? DomainRole = null)
{
    public RemoteWindowsProof? RemoteProof { get; init; }
    public PestoDiagnostic? Diagnostic { get; init; }
}

/// <summary>Read-only Windows/AD evidence. This script contains no mutation, task, repair or reboot command.</summary>
internal static class PowerShellReceiptEvidence
{
    public static NativeReceiptSnapshot Read(string domain, string? dc, string? guid, bool local,
        string modulePath, ProtectedWindowsCredential? credential, string? remoteComputer = null)
    {
        var computer = local ? Environment.MachineName : remoteComputer;
        if (!OperatingSystem.IsWindows()) return Unknown("La vérification Windows n’est pas disponible sur ce système.", new("windows.reader", computer));
        var stage = "windows.reader.start";
        try
        {
            // The common fixed bootstrap configures UTF-8 at both ends. Configuring only the parent decoder
            // corrupts non-ASCII OU names emitted by Windows PowerShell under its OEM console code page.
            var start = PowerShellFixedWorker.StartInfo(Script);
            using var process = Process.Start(start);
            if (process is null) return Unknown("Le lecteur Windows/AD n’a pas démarré.", new(stage, computer));
            using var job = OwnedMutationJob.Attach(process);
            var output = process.StandardOutput.ReadToEndAsync();
            var errors = process.StandardError.ReadToEndAsync();
            stage = "windows.reader";
            PowerShellFixedWorker.Send(process, Script, JsonSerializer.Serialize(new { Domain = domain, Server = dc ?? domain,
                Guid = guid, Local = local, ModulePath = modulePath, Credential = credential, RemoteComputer = remoteComputer }));
            if (!process.WaitForExit(30000))
            {
                try { process.Kill(entireProcessTree: true); } catch (Exception) { }
                return Unknown("La lecture Windows/AD a dépassé son délai de 30 secondes.",
                    DiagnosticFailure.FromNativeCode(stage, "1460", computer));
            }
            var json = output.GetAwaiter().GetResult();
            _ = errors.GetAwaiter().GetResult();
            return ParseReply(process.ExitCode, json, computer);
        }
        catch (Exception error)
        {
            return Unknown("Le lecteur Windows/AD n’a pas fourni de réponse exploitable.",
                DiagnosticFailure.FromException(stage, error, computer));
        }
    }

    internal static NativeReceiptSnapshot ParseReply(int exitCode, string json, string? computer = null)
    {
        if (exitCode != 0) return Unknown("Le lecteur Windows/AD s’est terminé en erreur.",
            DiagnosticFailure.FromNativeCode("windows.reader", exitCode.ToString(System.Globalization.CultureInfo.InvariantCulture), computer));
        if (json.Length is 0 or > 65536) return Unknown("Réponse Windows/AD absente ou trop volumineuse.", new("windows.reply", computer));
        try
        {
            using var document = JsonDocument.Parse(json);
            var r = document.RootElement;
            if (!IsClosedReply(r)) return Unknown("Réponse Windows/AD mal formée : champs absents, répétés ou de type inattendu.", new("windows.reply", computer));
            var failure = Text(r, "error");
            if (failure is not null)
            {
                // Only the compiled stage and numeric native code cross the boundary. An exception message
                // can contain a username, a protected credential envelope or native command text: discard it.
                var (stage, message) = ReceiptReadFailure(Text(r, "errorStage"));
                return Unknown(message, DiagnosticFailure.FromNativeCode(stage, Text(r, "errorCode"), computer));
            }
            return new NativeReceiptSnapshot(Date(r, "bootUtc"), Text(r, "machineId"), Text(r, "activeName"),
                Text(r, "configuredName"), Text(r, "domain"), Flag(r, "partOfDomain"), Flag(r, "secureChannel"),
                Text(r, "adGuid"), Text(r, "adName"), Text(r, "adOu"), Flag(r, "adProtected"), null, Flag(r, "domainController"), Number(r, "domainRole"));
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or ArgumentException)
        { return Unknown("Réponse Windows/AD illisible ou incomplète.", new("windows.reply", computer)); }
    }

    private static bool IsClosedReply(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object) return false;
        var fields = new HashSet<string>(StringComparer.Ordinal);
        foreach (var property in root.EnumerateObject())
        {
            if (!fields.Add(property.Name)) return false;
            var expected = property.Name switch
            {
                "bootUtc" or "machineId" or "activeName" or "configuredName" or "domain" or "adGuid" or "adName" or "adOu"
                    or "error" or "errorStage" or "errorCode" => JsonValueKind.String,
                "partOfDomain" or "secureChannel" or "adProtected" or "domainController" => JsonValueKind.True,
                "domainRole" => JsonValueKind.Number,
                _ => JsonValueKind.Undefined
            };
            if (expected == JsonValueKind.Undefined) return false;
            if (property.Value.ValueKind == JsonValueKind.Null) continue;
            if (expected == JsonValueKind.True)
            {
                if (property.Value.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) return false;
            }
            else if (property.Value.ValueKind != expected || expected == JsonValueKind.Number && !property.Value.TryGetInt32(out _)) return false;
        }
        // Every compiled reader response contains these sixteen nullable fields, including AD-only reads.
        // A missing/non-string error must never silently become success, and duplicates are never resolved last-wins.
        if (fields.Count != 16) return false;
        if (root.GetProperty("error").ValueKind == JsonValueKind.Null
            && (root.GetProperty("errorStage").ValueKind != JsonValueKind.Null || root.GetProperty("errorCode").ValueKind != JsonValueKind.Null)) return false;
        return Text(root, "bootUtc") is null || Date(root, "bootUtc") is not null;
    }

    private static NativeReceiptSnapshot Unknown(string reason, PestoDiagnostic? diagnostic = null) =>
        new(null, null, null, null, null, null, null, null, null, null, null, reason) { Diagnostic = diagnostic };
    private static (string Stage, string Message) ReceiptReadFailure(string? stage) => stage switch
    {
        "ad.module" => (stage, "Le lecteur n’a pas pu charger le composant Active Directory vérifié."),
        "credentials.explicit" => (stage, "Le lecteur n’a pas pu utiliser le compte AD protégé de cette session."),
        "windows.cim" => (stage, "La lecture WMI du nom, du domaine et du rôle Windows a échoué."),
        "windows.boot" => (stage, "L’événement de démarrage Windows n’a pas pu être confirmé."),
        "windows.registry" => (stage, "La lecture des noms Windows ou de MachineGuid dans le registre a échoué."),
        "windows.dcom" => (stage, "La lecture WMI distante par DCOM a échoué."),
        "ad.guid" => (stage, "L’identifiant du compte AD demandé n’est pas un GUID exploitable."),
        "ad.read" => (stage, "La lecture du compte ordinateur dans Active Directory a échoué."),
        "ad.ou" => (stage, "Les propriétés du compte AD n’ont pas pu être lues complètement."),
        _ => ("windows.reply", "Le lecteur Windows/AD a refusé la réponse ; aucune identité n’est confirmée.")
    };
    private static string? Text(JsonElement r, string key) => r.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
    private static bool? Flag(JsonElement r, string key) => r.TryGetProperty(key, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False ? v.GetBoolean() : null;
    private static int? Number(JsonElement r, string key) => r.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var number) ? number : null;
    private static DateTimeOffset? Date(JsonElement r, string key) => DateTimeOffset.TryParse(Text(r, key), System.Globalization.CultureInfo.InvariantCulture,
        System.Globalization.DateTimeStyles.None, out var value) ? value : null;

    public static string ConstantScript => Script;
    private static readonly string Script = BootIdentityScript.Source + """
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$secure=$null
$cim=$null
$stage='windows.reply'
$r=@{bootUtc=$null;machineId=$null;activeName=$null;configuredName=$null;domain=$null;partOfDomain=$null;secureChannel=$null;adGuid=$null;adName=$null;adOu=$null;adProtected=$null;domainController=$null;domainRole=$null;error=$null;errorStage=$null;errorCode=$null}
try{
  $j=[Console]::In.ReadToEnd()|ConvertFrom-Json
  $stage='ad.module'
  if(-not $j.ModulePath){throw 'Module absent.'}
  Import-Module -Name ([string]$j.ModulePath) -ErrorAction Stop
  $adp=@{Server=[string]$j.Server}
  $channel=@{Server=[string]$j.Server;ErrorAction='Stop'}
  if($j.Credential){
    $stage='credentials.explicit'
    $bytes=$null
    try{
      Add-Type -AssemblyName System.Security
      $bytes=[Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String([string]$j.Credential.blob),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
      $secure=New-Object Security.SecureString
      for($i=0;$i -lt $bytes.Length;$i+=2){$secure.AppendChar([char]([int]$bytes[$i] -bor ([int]$bytes[$i+1] -shl 8)))}
      $secure.MakeReadOnly()
      $adp.Credential=New-Object Management.Automation.PSCredential([string]$j.Credential.userName,$secure)
      $channel.Credential=$adp.Credential
    }finally{if($bytes){[Array]::Clear($bytes,0,$bytes.Length)}}
  }
  if($j.Local){
    $stage='windows.cim'
    $cs=Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction Stop
    $stage='windows.boot'
    $r.bootUtc=Get-PestoStableBootUtc
    $stage='windows.registry'
    $r.machineId=[string](Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Cryptography' -Name MachineGuid -ErrorAction Stop).MachineGuid
    $r.activeName=[string](Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\ComputerName\ActiveComputerName' -Name ComputerName -ErrorAction Stop).ComputerName
    $r.configuredName=[string](Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\ComputerName\ComputerName' -Name ComputerName -ErrorAction Stop).ComputerName
    $r.domain=[string]$cs.Domain
    $r.partOfDomain=[bool]$cs.PartOfDomain
    $r.domainRole=[int]$cs.DomainRole
    if($r.domainRole -ge 4){$r.domainController=$true}
    if($r.partOfDomain){try{$r.secureChannel=[bool](Test-ComputerSecureChannel @channel)}catch{$r.secureChannel=$null}}
  }
  if(-not $j.Local -and $j.RemoteComputer){
    $stage='credentials.explicit'
    if(-not $adp.Credential){throw 'Un compte AD explicite est nécessaire pour confirmer la cible distante.'}
    $stage='windows.dcom'
    $options=New-CimSessionOption -Protocol Dcom
    $cim=New-CimSession -ComputerName ([string]$j.RemoteComputer) -Credential $adp.Credential -SessionOption $options -ErrorAction Stop
    $cs=Get-CimInstance -ClassName Win32_ComputerSystem -CimSession $cim -ErrorAction Stop
    $r.activeName=[string]$cs.Name
    $r.domain=[string]$cs.Domain
    $r.partOfDomain=[bool]$cs.PartOfDomain
    $r.domainRole=[int]$cs.DomainRole
    if($r.domainRole -ge 4){$r.domainController=$true}
    # Optional complementary registry reads, as in V1: the authoritative WMI identity above is mandatory.
    try{
      $configured=Invoke-CimMethod -ClassName StdRegProv -Namespace root/default -CimSession $cim -MethodName GetStringValue -Arguments @{hDefKey=[uint32]2147483650;sSubKeyName='SYSTEM\CurrentControlSet\Control\ComputerName\ComputerName';sValueName='ComputerName'} -ErrorAction Stop
      if($configured.ReturnValue -eq 0){$r.configuredName=[string]$configured.sValue}
      $identity=Invoke-CimMethod -ClassName StdRegProv -Namespace root/default -CimSession $cim -MethodName GetStringValue -Arguments @{hDefKey=[uint32]2147483650;sSubKeyName='SOFTWARE\Microsoft\Cryptography';sValueName='MachineGuid'} -ErrorAction Stop
      if($identity.ReturnValue -eq 0){$r.machineId=[string]$identity.sValue}
    }catch{}
  }
  if($j.Guid){
    $stage='ad.guid'
    $id=[Guid]::Empty
    if(-not [Guid]::TryParse([string]$j.Guid,[ref]$id) -or $id -eq [Guid]::Empty){throw 'GUID absent.'}
    $stage='ad.read'
    $pc=Get-ADComputer -Identity $id -Properties Name,ObjectGUID,DistinguishedName,ProtectedFromAccidentalDeletion,userAccountControl -ErrorAction Stop @adp
    $stage='ad.ou'
    if($null -ne $pc.userAccountControl -and $r.domainController -ne $true){$r.domainController=(([long]$pc.userAccountControl -band 8192) -ne 0)}
    $r.adGuid=[string]$pc.ObjectGUID
    $r.adName=[string]$pc.Name
    $r.adProtected=if($pc.ProtectedFromAccidentalDeletion -is [bool]){[bool]$pc.ProtectedFromAccidentalDeletion}else{$null}
    $dn=[string]$pc.DistinguishedName
    for($i=0;$i -lt $dn.Length;$i++){
      if($dn[$i] -eq '\'){$i++;continue}
      if($dn[$i] -eq ','){$r.adOu=$dn.Substring($i+1);break}
    }
  }
}catch{
  $r.error='Lecture Windows/AD incomplète.'
  $r.errorStage=$stage
  # Native messages and command text are deliberately excluded from the response.
  $native=$_.Exception
  for($depth=0;$depth -lt 8 -and $native.InnerException;$depth++){$native=$native.InnerException}
  $r.errorCode=('0x{0:X8}' -f $native.HResult)
  $nativeCode=0
  if($native.PSObject.Properties['NativeErrorCode'] -and [int]::TryParse([string]$native.NativeErrorCode,[ref]$nativeCode)){$r.errorCode=[string]$nativeCode}
}
finally{if($cim){Remove-CimSession -CimSession $cim -ErrorAction SilentlyContinue};if($secure){$secure.Dispose()}}
$r|ConvertTo-Json -Depth 4 -Compress
""";
}
