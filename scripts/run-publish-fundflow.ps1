$root = Split-Path -Parent $PSScriptRoot
$log = Join-Path $env:TEMP 'stock-fundflow.log'
Set-Location -LiteralPath $root
try {
  $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
  if (-not $node) { $node = 'C:\MySoftware\Node\node.exe' }
  & $node (Join-Path $PSScriptRoot 'publish-fundflow.mjs') *>> $log
} catch {
  "ERROR $(Get-Date -Format o) $($_.Exception.Message)" | Out-File -FilePath $log -Append -Encoding utf8
}
