@echo off
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0Register-HwpSecurityModule.ps1"
set "hwpRegistrationExit=%ERRORLEVEL%"
echo Exit code: %hwpRegistrationExit%
pause
exit /b %hwpRegistrationExit%
