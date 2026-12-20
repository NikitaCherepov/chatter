param(
  [switch]$Force
)

$ErrorActionPreference = 'Stop'

# Newer voice configs use multi-codepoint phonemes unsupported by Piper 2023.11.14-2.
$spec = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../src/main/speech-model-manifest.json') -Raw | ConvertFrom-Json).piper

function Get-PiperDigest([string]$Path) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $stream = [IO.File]::OpenRead($Path)
    try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose() }
  } finally { $sha.Dispose() }
}

foreach ($folder in $spec.folders.PSObject.Properties) {
  $voice = @{
    Folder = $folder.Name
    BaseUrl = $spec.url + $folder.Value
    Files = @($spec.files.PSObject.Properties.Name | Where-Object { $_.StartsWith($folder.Name + '/') } | ForEach-Object { Split-Path $_ -Leaf })
  }
  $voiceDirectory = Join-Path $PSScriptRoot "..\models\piper-voices\$($voice.Folder)"
  New-Item -ItemType Directory -Force -Path $voiceDirectory | Out-Null

  foreach ($file in $voice.Files) {
    $destination = Join-Path $voiceDirectory $file
    $digest = $spec.fileHashes."$($voice.Folder)/$file"
    if (-not $Force -and (Test-Path -LiteralPath $destination -PathType Leaf) -and (Get-PiperDigest $destination) -eq $digest) {
      Write-Host "Already present: $destination"
      continue
    }

    Write-Host "Downloading $file..."
    $downloadUrl = "$($voice.BaseUrl)/${file}?download=true"
    $temp = "$destination.$([guid]::NewGuid()).tmp"
    try {
      Invoke-WebRequest -UseBasicParsing -Uri $downloadUrl -OutFile $temp
      if ((Get-PiperDigest $temp) -ne $digest) { throw "Piper checksum mismatch: $file" }
      Move-Item -LiteralPath $temp -Destination $destination -Force
    } finally {
      if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force }
    }
  }
}

Write-Host 'Two default Russian and two default English Piper voices are installed.'
