[CmdletBinding()]
param(
    [ValidateSet('Install','Check','Launch','Remove')][string]$Action = 'Launch',
    [string]$Address,
    [int]$Port = 8443
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
. "$PSScriptRoot\Firewall.ps1"
if (![Environment]::Is64BitProcess) { throw 'Run 64-bit Windows PowerShell.' }
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($Action -in 'Install','Remove' -and !$admin) { throw 'Run this setup action as administrator.' }
if ($Action -eq 'Launch' -and $admin) { throw 'Close this window. Launch Chrome as a normal user.' }

$base = [Environment]::GetFolderPath('ProgramFiles')
$root = Join-Path $base 'DomainRoute'
$folder = Join-Path $root 'Chrome'
$exe = Join-Path $folder 'chrome.exe'
$config = Join-Path $root 'guard.json'
$source = Join-Path $base 'Google\Chrome\Application'
$original = Join-Path $source 'chrome.exe'
$prefix = 'DomainRoute-Isolated-v1'
foreach ($path in $root,$folder,$config,$exe) {
    if ((Test-Path -LiteralPath $path) -and ((Get-Item -LiteralPath $path).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Refusing a redirected path: $path"
    }
}
if (Test-Path -LiteralPath $config) {
    $saved = Get-Content -LiteralPath $config -Raw | ConvertFrom-Json
    if ($Action -eq 'Install' -and $Address -and ($saved.Address -ne $Address -or $saved.Port -ne $Port)) {
        throw 'Run Remove first to change the endpoint.'
    }
    $Address = $saved.Address
    $Port = $saved.Port
} elseif ($Action -ne 'Install') {
    throw 'Windows Guard is not configured. Run Install first.'
} elseif (Test-Path -LiteralPath $root) {
    throw "Unexpected existing directory: $root"
}
if (!$Address) { $Address = Read-Host 'Public VPS IPv4 only, without password or device key' }
$plan = Get-DRRanges $Address $Port

if ($Action -in 'Install','Remove') {
    if (Get-Process -Name chrome -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) {
        throw 'Close the isolated Chrome before setup or removal.'
    }
    if ($Action -eq 'Remove') {
        # Never remove blocks while the isolated executable is present.
        if (Test-Path -LiteralPath $exe) { Remove-Item -LiteralPath $exe }
        Remove-DRBlocks $exe $prefix $plan
        Remove-Item -LiteralPath $config
        if (Test-Path -LiteralPath $folder) { Remove-Item -LiteralPath $folder -Recurse -Force }
        Remove-Item -LiteralPath $root
        Write-Host 'Removed isolated Chrome and DomainRoute firewall rules. User profile retained.'
        exit 0
    }
}

function Assert-DRSignature([string]$File) {
    $sig = Get-AuthenticodeSignature -LiteralPath $File
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '(^|, )O=Google LLC(,|$)') {
        throw 'Expected a valid Google LLC signature.'
    }
}
Assert-DRSignature $original
$version = (Get-Item -LiteralPath $original).VersionInfo.FileVersion
if ($version -notmatch '^\d+\.\d+\.\d+\.\d+$') { throw 'Invalid Chrome version.' }
if ($Action -eq 'Install') {
    Assert-DRFirewall
    if (!(Test-Path -LiteralPath $root)) {
        New-Item -ItemType Directory -Path $folder -Force | Out-Null
        @{Address=$Address;Port=$Port} | ConvertTo-Json | Set-Content -LiteralPath $config -Encoding ASCII
    }
    if (Test-Path -LiteralPath $exe) { Remove-Item -LiteralPath $exe }
    Remove-DRBlocks $exe $prefix $plan
    New-DRBlocks $exe $prefix $plan
    # Only copy runtime data from the administrator-managed Chrome installation.
    Copy-DRBrowser $source $folder
}
Assert-DRBlocks $exe $prefix $plan
Assert-DRSignature $exe
Assert-DRVersion $source $folder
Write-Host "Windows Guard verified for $exe -> $Address TCP $Port"
if ($Action -ne 'Launch') { exit 0 }
$dir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'DomainRoute\FirewallProfile'
$argsList = @(
    "--user-data-dir=$dir",
    '--proxy-server=https://127.0.0.1:1',
    "--host-resolver-rules=EXCLUDE $Address, MAP * ~NOTFOUND",
    '--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--disable-background-mode','--no-first-run','--no-default-browser-check',
    'chrome://extensions/'
)
& $exe @argsList
