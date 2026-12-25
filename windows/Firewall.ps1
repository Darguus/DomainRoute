# Windows PowerShell 5.1 compatible. No global profile or allow rules.
function Copy-DRBrowser($Source,$Folder) {
    $original = Join-Path $Source 'chrome.exe'
    $signature = Get-AuthenticodeSignature -LiteralPath $original
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|, )O=Google LLC(,|$)') {
        throw 'Expected a valid Google LLC signature.'
    }
    $version = (Get-Item -LiteralPath $original).VersionInfo.FileVersion
    if ($version -notmatch '^\d+\.\d+\.\d+\.\d+$') { throw 'Invalid Chrome version.' }
    $src = Join-Path $Source $version
    $dst = Join-Path $Folder $version
    & "$env:SystemRoot\System32\robocopy.exe" $src $dst /E /XJ /XF *.exe /XD Installer /R:1 /W:1 /NFL /NDL /NJH /NJS | Out-Null
    if ($LASTEXITCODE -ge 8) { throw 'Could not copy Chrome runtime.' }
    Copy-Item -LiteralPath $original -Destination (Join-Path $Folder 'chrome.exe')
}

function Assert-DRVersion($Source,$Folder) {
    $version = (Get-Item -LiteralPath (Join-Path $Source 'chrome.exe')).VersionInfo.FileVersion
    if ($version -notmatch '^\d+\.\d+\.\d+\.\d+$') { throw 'Invalid Chrome version.' }
    foreach ($relative in 'chrome.exe',"$version\chrome.dll") {
        $a = Get-FileHash -LiteralPath (Join-Path $Folder $relative)
        $b = Get-FileHash -LiteralPath (Join-Path $Source $relative)
        if ($a.Hash -ne $b.Hash) { throw 'Chrome changed. Run Install again to update the isolated copy.' }
    }
}

function Get-DRRanges([string]$Address, [int]$Port) {
    $ip = $null
    if (![Net.IPAddress]::TryParse($Address,[ref]$ip) -or
        $ip.AddressFamily -ne 'InterNetwork' -or $ip.ToString() -cne $Address) {
        throw 'Expected a canonical public IPv4 address.'
    }
    $oct = $ip.GetAddressBytes()
    if ($oct[0] -in 0,10,127 -or $oct[0] -ge 224 -or
        ($oct[0] -eq 100 -and $oct[1] -in 64..127) -or
        ($oct[0] -eq 172 -and $oct[1] -in 16..31) -or
        $Address -match '^(169\.254|192\.168|192\.0\.0|192\.0\.2|192\.88\.99|198\.1[89]|198\.51\.100|203\.0\.113)\.' -or
        $Address -eq '168.63.129.16') { throw 'Use the public IPv4 of your own VPS.' }
    if ($Port -lt 3 -or $Port -gt 65533) { throw 'Expected TCP port 3..65533.' }
    [array]::Reverse($oct)
    $n = [BitConverter]::ToUInt32($oct,0)
    $lo = [BitConverter]::GetBytes([uint32]($n-1))
    $hi = [BitConverter]::GetBytes([uint32]($n+1))
    [array]::Reverse($lo)
    [array]::Reverse($hi)
    return @{
        OtherIPv4 = @{RemoteAddress=@("0.0.0.0-$($lo -join '.')","$($hi -join '.')-255.255.255.255")}
        IPv6 = @{RemoteAddress=@('::/1','8000::/1')}
        UDP = @{Protocol='UDP'}
        OtherTCP = @{Protocol='TCP'; RemotePort=@("1-$($Port-1)","$($Port+1)-65535")}
    }
}

function Assert-DRFirewall {
    foreach ($name in 'MpsSvc','BFE') {
        if ((Get-Service -Name $name).Status -ne 'Running') { throw "Stopped: $name" }
    }
    $profiles = @(Get-NetFirewallProfile -PolicyStore ActiveStore)
    foreach ($name in 'Domain','Public','Private') {
        $profile = @($profiles | Where-Object Name -eq $name)
        if ($profile.Count -ne 1 -or "$($profile[0].Enabled)" -ne 'True' -or
            "$($profile[0].AllowLocalFirewallRules)" -eq 'False') { throw "Inactive firewall or local rules disabled: $name" }
    }
}

function New-DRBlocks($Program,$Prefix,$Plan) {
    foreach ($kind in $Plan.Keys) {
        $options = $Plan[$kind]
        $id = "$Prefix-$kind"
        New-NetFirewallRule -PolicyStore PersistentStore -Name $id -DisplayName $id -Group 'DomainRoute' -Profile Any -Program $Program -Action Block -Direction Outbound -Enabled True @options | Out-Null
    }
}

function Assert-DRBlocks($Program,$Prefix,$Plan) {
    Assert-DRFirewall
    foreach ($kind in $Plan.Keys) {
        $id = "$Prefix-$kind"
        $found = @(Get-NetFirewallRule -Name $id -PolicyStore ActiveStore)
        if ($found.Count -ne 1) { throw "Missing firewall rule $id" }
        $rule = $found[0]
        $app = $rule | Get-NetFirewallApplicationFilter
        $ports = $rule | Get-NetFirewallPortFilter
        $addr = $rule | Get-NetFirewallAddressFilter
        $expected = @{Protocol='Any'; RemotePort=@('Any'); RemoteAddress=@('Any')}
        foreach ($k in $Plan[$kind].Keys) { $expected[$k] = $Plan[$kind][$k] }
        $status = @($rule.EnforcementStatus | ForEach-Object { "$_" })
        if ($rule.Name -ne $id -or $rule.Group -ne 'DomainRoute' -or
            "$($rule.Action)" -ne 'Block' -or "$($rule.Direction)" -ne 'Outbound' -or
            "$($rule.Enabled)" -ne 'True' -or "$($rule.Profile)" -ne 'Any' -or
            !($status -contains 'Enforced' -or $status -contains 'Full') -or
            @($status | Where-Object { $_ -notin 'Enforced','Full','ProfileInactive' }).Count -or
            [Environment]::ExpandEnvironmentVariables($app.Program) -ne $Program -or
            "$($ports.Protocol)" -ne $expected.Protocol -or
            "$($ports.LocalPort)" -ne 'Any' -or "$($addr.LocalAddress)" -ne 'Any' -or
            (($ports.RemotePort | Sort-Object) -join ',') -ne (($expected.RemotePort | Sort-Object) -join ',') -or
            (($addr.RemoteAddress | Sort-Object) -join ',') -ne (($expected.RemoteAddress | Sort-Object) -join ',')) {
            throw "Rule is inactive or differs from required scope: $id"
        }
    }
}

function Remove-DRBlocks($Program,$Prefix,$Plan) {
    foreach ($kind in $Plan.Keys) {
        $id = "$Prefix-$kind"
        $rule = Get-NetFirewallRule -PolicyStore PersistentStore -Name $id -ErrorAction SilentlyContinue
        if (!$rule) { continue }
        $app = $rule | Get-NetFirewallApplicationFilter
        if ($rule.Group -ne 'DomainRoute' -or [Environment]::ExpandEnvironmentVariables($app.Program) -ne $Program) {
            throw "Not a DomainRoute rule for this executable: $id"
        }
        Remove-NetFirewallRule -PolicyStore PersistentStore -Name $id
    }
}
