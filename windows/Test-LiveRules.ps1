# Administrative integration test. Only transient block rules on a disposable
# copy of chrome.exe. No browser launch, profile changes or network requests.
[CmdletBinding()]
param([guid]$RunId = [guid]::NewGuid(),[switch]$WaitForProbe)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
. "$PSScriptRoot\Firewall.ps1"
$base = [Environment]::GetFolderPath('ProgramFiles')
$prefix = "DomainRoute-Test-$RunId"
$temp = Join-Path $base $prefix
$exe = Join-Path $temp 'chrome.exe'
$plan = Get-DRRanges '1.1.1.1' 8443
Assert-DRFirewall
New-Item -ItemType Directory -Path $temp | Out-Null
$failed = $false
try {
    $source = Join-Path $base 'Google\Chrome\Application'
    if ($WaitForProbe) { Copy-DRBrowser $source $temp }
    else { Copy-Item -LiteralPath (Join-Path $source 'chrome.exe') -Destination $exe }
    New-DRBlocks $exe $prefix $plan
    Assert-DRBlocks $exe $prefix $plan
    if ($WaitForProbe) {
        Assert-DRVersion $source $temp
        New-Item -ItemType File -Path (Join-Path $temp 'ready') | Out-Null
        Start-Sleep -Seconds 45
        if (Get-Process -Name chrome -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) {
            throw 'Probe still running. Close it before cleanup.'
        }
    }
    Disable-NetFirewallRule -PolicyStore PersistentStore -Name "$prefix-UDP" | Out-Null
    $rejected = $false
    try { Assert-DRBlocks $exe $prefix $plan } catch { $rejected=$true }
    if (!$rejected) { throw 'Missing UDP block was accepted.' }
} catch {
    $failed = $true
    $diagnostic = @($_.Exception.Message,$_.ScriptStackTrace)
    foreach ($kind in $plan.Keys) {
        $r = Get-NetFirewallRule -Name "$prefix-$kind" -PolicyStore ActiveStore -ErrorAction SilentlyContinue
        if ($r) {
            $p = $r | Get-NetFirewallPortFilter
            $a = $r | Get-NetFirewallAddressFilter
            $diagnostic += "$kind $($r.EnforcementStatus) $($r.Enabled) $($r.Profile) $($p.Protocol) $($p.RemotePort) $($a.RemoteAddress)"
        }
    }
    $diagnostic | Set-Content -LiteralPath (Join-Path $temp 'result.txt') -Encoding UTF8
} finally {
    if (Test-Path -LiteralPath $exe) { Remove-Item -LiteralPath $exe }
    Remove-DRBlocks $exe $prefix $plan
    if (!$failed -and $temp -eq (Join-Path $base "DomainRoute-Test-$RunId")) {
        Remove-Item -LiteralPath $temp -Recurse -Force
    }
}
if ($failed) { exit 1 }
Write-Host 'PASS: real scoped block rules, missing-rule refusal and cleanup'
