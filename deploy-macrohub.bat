@echo off
rem Publishes MacroHub to GitHub Pages (jakercod.github.io/macro-hub). Double-click to run.
cd /d "%~dp0"
git add app.js index.html sw.js deploy-macrohub.bat
git commit -m "Life OS link: sync food log to the logbook, use Life OS calorie targets"
git push
echo.
echo Done. GitHub Pages updates in a minute or two.
pause
