@echo off
rem Apercu de TOUTE l extension (shell v2) : son vrai code, sa vraie navigation, tous les modules, aux tailles PC,
rem panel et mobile, cote a cote, en viewer, moderateur ou streamer. Donnees fictives locales : aucun appel au Core,
rem a Twitch, a OBS, au Studio installe ni a l extension publiee ; rien n est debite. Fermer cette fenetre arrete tout.
rem Le Dragon montre ton vrai dragon si son kit d apercu existe deja (construit par "Dragon Extension Apercu.cmd").
cd /d "%~dp0"
set KIT=%USERPROFILE%\Documents\Raptoru 2.0 - Worktrees\_recherches\dragon-ext-preview-2026-12-09\kit
if exist "%KIT%\kit.json" set DRAGON_PREVIEW_DIR=%KIT%
node preview\preview.mjs
if errorlevel 1 pause
