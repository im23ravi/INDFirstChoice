@echo off
title Machinzo 2-Step Reset
echo Phone aur recovery codes dono kho gaye hon tabhi yeh chalayein.
echo Isse admin ka 2-step login band ho jayega. Passcode aur data waise hi rahenge.
echo Pehle app ki kaali window band kar dein.
echo.
pause
set ADMIN_2FA_RESET=true
call "%~dp0Machinzo Start.bat"
