# No Windows policy changes. Simulated NetSecurity commands never touch ActiveStore.
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
. "$PSScriptRoot\Firewall.ps1"
function Assert-DRTest($ok,$name) { if (!$ok) { throw "Failed: $name" } }
function Assert-DRRefusal([scriptblock]$Action) {
    try { & $Action } catch { return }
    throw "Expected refusal: $Action"
}
foreach ($bad in '0.0.0.0','::1','127.0.0.1','169.254.169.254','100.64.0.1','172.20.1.1','192.168.1.2','10.0.0.1','192.0.2.3','1.2.3','224.0.0.1','1.1.1.1/24','1.1.1.1,Any','proxy.test') {
    Assert-DRRefusal { Get-DRRanges $bad 8443 }
}
foreach ($port in 0,1,65535,65536) { Assert-DRRefusal { Get-DRRanges '1.1.1.1' $port } }
$edge = Get-DRRanges '128.0.0.0' 443
Assert-DRTest (($edge.OtherIPv4.RemoteAddress -join ',') -eq '0.0.0.0-127.255.255.255,128.0.0.1-255.255.255.255') 'byte boundary'
Assert-DRTest (($edge.OtherTCP.RemotePort -join ',') -eq '1-442,444-65535') 'port boundary'
$plan=Get-DRRanges '8.8.8.8' 8443
Assert-DRTest ($plan.Count -eq 4 -and $plan.UDP.Protocol -eq 'UDP') 'protocol coverage'
$program='C:\Program Files\DomainRoute\Chrome\chrome.exe'
$prefix='DomainRoute-test'
$store=@{}
$firewallOn='True'
function Get-Service($Name) { @{Status='Running'} }
function Get-NetFirewallProfile($PolicyStore) {
    foreach ($n in 'Domain','Public','Private') {
        [pscustomobject]@{Name=$n;Enabled=$firewallOn;AllowLocalFirewallRules='True'}
    }
}
function New-NetFirewallRule($Name,$DisplayName,$Group,$Program,$Enabled,$PolicyStore,$Action,$Direction,$Profile,$Protocol='Any',$RemoteAddress='Any',$RemotePort='Any') {
    $store[$Name]=[pscustomobject]@{
        Name=$Name; Group=$Group; Program=$Program; Enabled=$Enabled; Profile=$Profile
        Direction=$Direction; Action=$Action; EnforcementStatus=@('ProfileInactive','Enforced')
        Protocol=$Protocol; RemoteAddress=$RemoteAddress; RemotePort=$RemotePort
        LocalAddress='Any'; LocalPort='Any'
    }
}
function Get-NetFirewallRule($Name,$PolicyStore,$ErrorAction) { $store[$Name] }
function Get-NetFirewallApplicationFilter { process { $_ } }
function Get-NetFirewallAddressFilter { process { $_ } }
function Get-NetFirewallPortFilter { process { $_ } }
function Remove-NetFirewallRule($Name,$PolicyStore) { $store.Remove($Name) }
New-DRBlocks $program $prefix $plan
Assert-DRBlocks $program $prefix $plan
foreach ($field in @(@('Program','C:\Program Files\Google\Chrome\Application\chrome.exe'),
    @('Direction','Inbound'),@('Enabled','False'),@('Action','Allow'),@('Profile','Private'),
    @('RemotePort','80'),@('Protocol','TCP'),@('RemoteAddress','10.1.2.3'),@('EnforcementStatus','DisabledObject'))) {
    $rule=$store["$prefix-UDP"]
    $prop=$field[0]
    $prev=$rule.$prop
    $rule.$prop=$field[1]
    Assert-DRRefusal { Assert-DRBlocks $program $prefix $plan }
    $rule.$prop=$prev
}
$firewallOn='False'
Assert-DRRefusal { Assert-DRBlocks $program $prefix $plan }
$firewallOn='True'
Assert-DRRefusal { Remove-DRBlocks 'C:\other.exe' $prefix $plan }
Assert-DRTest ($store.Count -eq 4) 'wrong path cleanup refused'
$store.Remove("$prefix-IPv6")
Assert-DRRefusal { Assert-DRBlocks $program $prefix $plan }
Remove-DRBlocks $program $prefix $plan
Assert-DRTest ($store.Count -eq 0) 'cleanup'
Write-Host 'PASS: IPv4, IPv6, UDP, TCP, profile status, drift and scoped cleanup'

function Get-Item($LiteralPath) { @{VersionInfo=@{FileVersion='159.0.1.2'}} }
function Get-FileHash($LiteralPath) {
    if ($LiteralPath -like '*\isolated\*' -and $LiteralPath.EndsWith($changed)) { return @{Hash='stale'} }
    return @{Hash='verified'}
}
$changed='none'
Assert-DRVersion 'C:\source' 'C:\isolated'
foreach ($changed in 'chrome.exe','chrome.dll') {
    Assert-DRRefusal { Assert-DRVersion 'C:\source' 'C:\isolated' }
}
Write-Host 'PASS: changed executable or Chrome library requires update'
