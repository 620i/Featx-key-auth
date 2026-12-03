@echo off
chcp 65001 >nul
echo ========================================
echo   Featx Launcher - Subir para o GitHub
echo ========================================
echo.

set /p USUARIO=Digite seu usuario do GitHub: 
set /p REPO=Digite o nome do repositorio (ex: featx-launcher): 

echo.
echo Configurando git...

git init

git checkout -B main

git add .

git diff --cached --quiet
if %ERRORLEVEL% NEQ 0 (
    git commit -m "update"
) else (
    echo Nada novo para commitar.
)

echo.
echo Conectando ao repositorio...

git remote get-url origin >nul 2>&1
if %ERRORLEVEL% == 0 (
    echo Remote origin ja existe. Atualizando URL...
    git remote set-url origin https://github.com/%USUARIO%/%REPO%.git
) else (
    git remote add origin https://github.com/%USUARIO%/%REPO%.git
)

git push -u origin main --force

echo.
echo ========================================
echo   Feito! Acesse o GitHub para acompanhar
echo   a compilacao na aba "Actions"
echo ========================================
pause