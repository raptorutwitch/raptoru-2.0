@echo off
rem Arrete l apercu de l extension lance par "Apercu extension complete.cmd" (seulement lui : le programme qui ecoute le
rem port 4481 et execute preview\preview.mjs).
powershell -NoProfile -ExecutionPolicy Bypass -Command "$c = Get-NetTCPConnection -LocalPort 4481 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; $p = if ($c) { Get-CimInstance Win32_Process -Filter \"ProcessId=$($c.OwningProcess)\" }; if ($p -and $p.CommandLine -match 'preview\.mjs') { Stop-Process -Id $p.ProcessId -Force; 'Apercu arrete.' } elseif ($c) { 'Le port 4481 est pris par un autre programme : rien arrete.' } else { 'Aucun apercu ouvert.' }"
ping -n 5 127.0.0.1 >nul
