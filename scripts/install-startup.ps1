# Adds (or with -Remove, deletes) a shortcut in your Startup folder that runs
# SpotifyLCD hidden when you sign in to Windows.
param([switch]$Remove)

$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'SpotifyLCD.lnk'

if ($Remove) {
  if (Test-Path $lnk) { Remove-Item $lnk; 'Removed the SpotifyLCD startup shortcut.' }
  else { 'No SpotifyLCD startup shortcut found.' }
  return
}

$root = Split-Path -Parent $PSScriptRoot
$shell = New-Object -ComObject WScript.Shell
$s = $shell.CreateShortcut($lnk)
$s.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
$s.Arguments = '"' + (Join-Path $PSScriptRoot 'run-hidden.vbs') + '"'
$s.WorkingDirectory = $root
$s.Description = 'SpotifyLCD lyrics server for the NZXT Kraken LCD'
$s.Save()
"Added $lnk. SpotifyLCD will start hidden at sign-in; logs go to $root\logs\server.log."
