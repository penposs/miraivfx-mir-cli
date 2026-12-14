# The private release key never leaves the Windows user key store.
param([ValidateSet('init','public','sign')][string]$Action='public')
$ErrorActionPreference='Stop'
$name='MiraiVFX.CLI.Release.v1'
if ($Action -eq 'init' -and ![Security.Cryptography.CngKey]::Exists($name)) {
    $options=[Security.Cryptography.CngKeyCreationParameters]::new()
    $options.KeyUsage=[Security.Cryptography.CngKeyUsages]::Signing
    $options.ExportPolicy=[Security.Cryptography.CngExportPolicies]::None
    $key=[Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::ECDsaP256,$name,$options)
} else {
    $key=[Security.Cryptography.CngKey]::Open($name)
}
try {
    if ($key.IsMachineKey -or $key.IsEphemeral -or $key.ExportPolicy -ne [Security.Cryptography.CngExportPolicies]::None -or
        $key.KeyUsage -ne [Security.Cryptography.CngKeyUsages]::Signing -or $key.Algorithm.Algorithm -ne 'ECDSA_P256') {
        throw 'Unexpected signing key policy'
    }
    if ($Action -eq 'sign') {
        $data=[Convert]::FromBase64String([Console]::ReadLine())
        if ($data.Length -gt 4096 -or ![Text.Encoding]::UTF8.GetString($data).StartsWith("mir-cli-release-v1`n")) { throw "Invalid signing context" }
        $signer=[Security.Cryptography.ECDsaCng]::new($key)
        try {
            $signer.HashAlgorithm=[Security.Cryptography.CngAlgorithm]::Sha256
            [Convert]::ToBase64String($signer.SignData($data))
        } finally { $signer.Dispose() }
    } else {
        $public=$key.Export([Security.Cryptography.CngKeyBlobFormat]::EccPublicBlob)
        if ($public.Length -ne 72) { throw "Unexpected key type" }
        [Convert]::ToBase64String([byte[]](@(4)+$public[8..71]))
    }
} finally { $key.Dispose() }
