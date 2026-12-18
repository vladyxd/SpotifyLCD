# Stops the SpotifyLCD server. The port comes from PORT in .env (default 3200),
# or pass -Port. Only a node process is stopped.
param([int]$Port = 0)

if ($Port -eq 0) {
  $Port = 3200
  $envFile = Join-Path (Split-Path -Parent $PSScriptRoot) '.env'
  if (Test-Path $envFile) {
    $line = Select-String -Path $envFile -Pattern '^\s*PORT\s*=\s*(\d+)' | Select-Object -First 1
    if ($line) { $Port = [int]$line.Matches[0].Groups[1].Value }
  }
}

$conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if (-not $conns) { "Nothing is listening on port $Port."; return }
foreach ($c in $conns) {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"
  if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -match 'src[\\/]server\.js') {
    Stop-Process -Id $p.ProcessId
    "Stopped SpotifyLCD (PID $($p.ProcessId)) on port $Port."
  } elseif ($p) {
    "Port $Port belongs to $($p.Name) (PID $($p.ProcessId)): $($p.CommandLine). Not SpotifyLCD, left it alone."
  }
}
