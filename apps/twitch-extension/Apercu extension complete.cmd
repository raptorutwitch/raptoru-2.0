@echo off
rem Apercu de TOUTE l extension (shell v2) : son vrai code, sa vraie navigation, tous les modules, aux tailles PC,
rem panel et mobile, cote a cote, en viewer, moderateur ou streamer. Donnees fictives locales : aucun appel au Core,
rem a Twitch, a OBS, au Studio installe ni a l extension publiee ; rien n est debite.
rem Le serveur tourne en arriere-plan, sans fenetre (une console Windows en mode "Selection" le figeait) ; s il tourne
rem deja, la page s ouvre simplement. Pour l arreter : "Arreter apercu extension.cmd". Journal : %TEMP%\raptoru-apercu.log
rem Le Dragon montre ton vrai dragon si son kit d apercu existe deja (construit par "Dragon Extension Apercu.cmd").
cd /d "%~dp0"
set KIT=%USERPROFILE%\Documents\Raptoru 2.0 - Worktrees\_recherches\dragon-ext-preview-2026-12-09\kit
if exist "%KIT%\kit.json" set DRAGON_PREVIEW_DIR=%KIT%
powershell -NoProfile -ExecutionPolicy Bypass -Command "if (Get-NetTCPConnection -LocalPort 4481 -State Listen -ErrorAction SilentlyContinue) { Start-Process 'http://127.0.0.1:4481/' } else { Start-Process node -ArgumentList 'preview\preview.mjs' -WindowStyle Hidden -RedirectStandardOutput \"$env:TEMP\raptoru-apercu.log\" -RedirectStandardError \"$env:TEMP\raptoru-apercu-erreurs.log\" }"
echo Apercu : http://127.0.0.1:4481/  (la page s ouvre dans ton navigateur)
ping -n 5 127.0.0.1 >nul
