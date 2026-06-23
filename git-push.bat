@echo off
cd /d "%~dp0"

git config --global user.email "eclee0825@kookmin.ac.kr"
git config --global user.name "eclee0825"

git init
git add .
git commit -m "Initial commit: MyStock Lab"
git branch -M main
git remote remove origin 2>nul
git remote add origin https://github.com/eclee0825/lalala.git
git push -u origin main

pause
