@echo off
cd /d "%~dp0"

git add .
git commit -m "fix: remove invalid Vercel runtime spec"
git push

pause
