@echo off
cd /d "%~dp0"
powershell -NoProfile -Command "$port=5199; if ($env:ISLAND_LAUNCHER_PORT) { $port=[int]$env:ISLAND_LAUNCHER_PORT }; $url='http://127.0.0.1:'+$port; try { $s=Invoke-RestMethod -Uri ($url+'/api/status') -TimeoutSec 4; if ($s.app -ne 'island-launcher') { throw 'Unknown service' }; if ($s.preparing -or $s.active.Count) { throw ('Exit Island and its tasks first: '+($s.active -join ', ')) }; Invoke-RestMethod -Method Post -Uri ($url+'/api/shutdown') -Headers @{Origin=$url} -TimeoutSec 4 | Out-Null; Write-Host 'Launcher stopped' } catch { Write-Warning $_.Exception.Message }"
pause
