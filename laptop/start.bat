@echo off
title Machinzo Demo
cd /d "%~dp0"
if exist "setup\ready-v@V@.txt" goto run
echo Naya version setup ho raha hai, kripya 1-2 minute rukiye...
if exist "node.exe" del /q "node.exe" >nul 2>&1
if exist "node.exe" goto running
copy /b /y "setup\v@V@part0"+"setup\v@V@part1"+"setup\v@V@part2"+"setup\v@V@part3"+"setup\v@V@part4" "setup\demo-v@V@.zip" >nul
if errorlevel 1 goto fail
if exist "app" rmdir /s /q "app"
"%SystemRoot%\System32\tar.exe" -xf "setup\demo-v@V@.zip"
if errorlevel 1 goto fail
echo ok>"setup\ready-v@V@.txt"
del /q @OLD_FILES@ >nul 2>&1
:run
"%~dp0node.exe" "%~dp0app\launch.mjs"
goto end
:running
echo.
echo App abhi chal raha hai. Uski purani window band karke yeh file dobara kholein.
goto end
:fail
echo.
echo Setup poora nahi hua. Is window ka screenshot bhej dijiye.
:end
echo.
pause
