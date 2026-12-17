$ErrorActionPreference = 'Stop'
$models = @(
    @{ Name = 'opus-mt-en-zh'; Revision = '046f55aec303cdee3e0318604406d4df20f1e8ea'; Encoder = 'D3B7912BF6A9BD27E4C074C2DF91D4FF3D5B4BC5F7F6C8D7CC9C805C98FBAFEE'; Decoder = '023BE4F841F4C47CD65FFFCBAA81C0D99D7F7E0138F7BA0E03FA220A4E688AFF' },
    @{ Name = 'opus-mt-ROMANCE-en'; Revision = 'f60feaabe8bb435a5871e7702b25f53a01e770f8'; Encoder = '13750BA31EE80C88F6BBB28AA03320674C50394EFB95F791D5C4F5C8894232BF'; Decoder = '5C0D95A8072A463C747343CF25AC9B4A17E9A90E08131E7EFAB12691CA13C979' },
    @{ Name = 'opus-mt-de-en'; Revision = '399dfd68706739fffd503f876093e455ae268a06'; Encoder = '4CEDDA8F8C89B72A42B3C6CD1E7A27F2DE24457093E3BF80CB3E46829641FCD8'; Decoder = '4712800584B2D77C2F9E620BF29523E2B20B62F65ADE5011EE01780E2B0EA5D3' },
    @{ Name = 'opus-mt-ar-en'; Revision = '09c7556866400dcc53562ba8d7035119e7d9a2c1'; Encoder = 'D9B0D612ACFF86CF87634B49BDA566D1EF39B312837DE549786EA18FECEFC708'; Decoder = 'CDB25AE736AFE9D48035B0EA311AB4B25F315810FAB7F3C6F6CB0D8D87AF35FA' },
    @{ Name = 'opus-mt-ja-en'; Revision = '1a906cfaaf7c8f4193f67f5885c082aa6dbd9d16'; Encoder = '345262B16BCDDA1468B0F3380C112B7CE79F731176B4B1D21F6EDD5B2AE0D25C'; Decoder = 'B304D0014E4E1575437B6AF95467B6CB54405D923732D8359113BD6DBBEE93C0' },
    @{ Name = 'opus-mt-ko-en'; Revision = 'd9fa1ac6008242100fecb4fff9b0a5917a1be81f'; Encoder = '210E1D2CB5B457CDEEFFE288099CC9D1DF9F13C35DC3D39FDE4BA252AF877380'; Decoder = 'E131732653A6D3CEC42A8B65F8844980042B036BDACA931446BC4B3530BC3506' }
)
$root = Join-Path (Split-Path $PSScriptRoot -Parent) 'build\extraResources\offline-translation'
foreach ($model in $models) {
    $dir = Join-Path $root $model.Name
    New-Item -ItemType Directory -Force -Path $dir, (Join-Path $dir 'onnx') | Out-Null
    $files = @('config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json',
        'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx')
    foreach ($file in $files) {
        $destination = Join-Path $dir $file.Replace('/', '\')
        $expected = if ($file -eq 'onnx/encoder_model_quantized.onnx') { $model.Encoder }
            elseif ($file -eq 'onnx/decoder_model_merged_quantized.onnx') { $model.Decoder }
            else { $null }
        if ($expected -and (Test-Path $destination) -and (Get-FileHash $destination -Algorithm SHA256).Hash -eq $expected) {
            continue
        }
        Write-Host "Downloading $($model.Name) $file"
        $uri = "https://huggingface.co/Xenova/$($model.Name)/resolve/$($model.Revision)/$file"
        Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $destination -TimeoutSec 600
        if ($expected -and (Get-FileHash $destination -Algorithm SHA256).Hash -ne $expected) {
            throw "Checksum mismatch for $($model.Name) $file"
        }
    }
}
