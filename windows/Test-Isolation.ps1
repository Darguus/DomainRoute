# Launch from a normal PowerShell window. Only the temporary firewall setup elevates.
$ErrorActionPreference='Stop'
if (([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run as a standard user.' }
. "$PSScriptRoot\Firewall.ps1"
$id = [guid]::NewGuid()
$base = [Environment]::GetFolderPath('ProgramFiles')
$temp = Join-Path $base "DomainRoute-Test-$id"
$test = Join-Path $PSScriptRoot 'Test-LiveRules.ps1'
$admin = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Verb RunAs -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','RemoteSigned','-File',('"' + $test + '"'),'-RunId',$id,'-WaitForProbe') -PassThru
try {
    while (!(Test-Path -LiteralPath (Join-Path $temp 'ready'))) {
        if ($admin.HasExited) { throw 'Temporary rules unavailable.' }
        Start-Sleep -Milliseconds 200
    }
    $plan = Get-DRRanges '1.1.1.1' 8443
    Assert-DRBlocks (Join-Path $temp 'chrome.exe') "DomainRoute-Test-$id" $plan
    Assert-DRVersion (Join-Path $base 'Google\Chrome\Application') $temp
    node "$PSScriptRoot\probe.mjs" "$id"
    if ($LASTEXITCODE) { throw 'Network probe failed.' }
} finally {
    $admin.WaitForExit()
    if (Test-Path -LiteralPath (Join-Path $temp 'result.txt')) { Get-Content -LiteralPath (Join-Path $temp 'result.txt') }
    $count = @(Get-NetFirewallRule -Name "DomainRoute-Test-$id-*" -ErrorAction SilentlyContinue).Count
    Write-Host "Temporary firewall rules remaining: $count"
    if ($admin.ExitCode -ne 0 -or $count -or (Test-Path -LiteralPath $temp)) { throw "Check test cleanup: $temp" }
}
