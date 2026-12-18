param([string]$Repository = 'https://github.com/jamesondh/chimera-vocal-synth.git')
$ErrorActionPreference = 'Stop'
$revision = 'ea1e935c3eda32424215d3104dd6d6cc9c187b93'
$desktop = Split-Path $PSScriptRoot
$patch = Join-Path $desktop 'native/chimera/speech.patch'
$output = Join-Path $desktop 'models/chimera'
$stamp = Join-Path $output 'build-id'
$sha256 = [System.Security.Cryptography.SHA256]::Create()
try {
  $hash = $sha256.ComputeHash([IO.File]::ReadAllBytes($patch))
  $key = $revision + '-' + [BitConverter]::ToString($hash).Replace('-', '')
} finally {
  $sha256.Dispose()
}
if ((Test-Path $stamp) -and (Get-Content $stamp -Raw).Trim() -eq $key -and (Test-Path (Join-Path $output 'chimera.exe'))) { return }

function Invoke-Checked($command, [string[]]$arguments) {
  & $command @arguments
  if ($LASTEXITCODE -ne 0) { throw "$command failed ($LASTEXITCODE)" }
}
$parent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$source = Join-Path $parent ('chatter-chimera-' + [guid]::NewGuid().ToString('N'))
New-Item $source -ItemType Directory | Out-Null
try {
  Invoke-Checked git @('-C', $source, 'init', '--quiet')
  Invoke-Checked git @('-C', $source, 'config', 'core.autocrlf', 'false')
  Invoke-Checked git @('-C', $source, 'fetch', '--depth=1', $Repository, $revision)
  Invoke-Checked git @('-C', $source, 'checkout', '--quiet', '--detach', 'FETCH_HEAD')
  Invoke-Checked git @('-C', $source, 'apply', '--whitespace=nowarn', $patch)
  Push-Location $source
  try { Invoke-Checked cargo @('build', '--locked', '--release', '--target-dir', 'target', '-p', 'chimera-cli') }
  finally { Pop-Location }

  New-Item $output -ItemType Directory -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $source 'target/release/chimera.exe') -Destination $output
  Copy-Item -LiteralPath (Join-Path $source 'LICENSE') -Destination $output
  Copy-Item -LiteralPath (Join-Path $source 'public/data/CMUDICT-LICENSE.txt') -Destination $output
  Set-Content -LiteralPath $stamp -Value $key -Encoding ascii
} finally {
  $resolved = (Resolve-Path -LiteralPath $source).Path
  if ([IO.Path]::GetDirectoryName($resolved) -eq $parent.TrimEnd('\','/') -and
      [IO.Path]::GetFileName($resolved) -match '^chatter-chimera-[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $resolved -Recurse -Force
  }
}
