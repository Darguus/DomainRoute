@echo off
setlocal DisableDelayedExpansion
set "chrome=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%chrome%" set "chrome=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not exist "%chrome%" set "chrome=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not exist "%chrome%" goto missing
if not defined LOCALAPPDATA goto missing
rem A local HTTPS sink is the baseline before extension startup and after disable.
set "guard=--proxy-server=https://127.0.0.1:1 --disable-quic --force-webrtc-ip-handling-policy=disable_non_proxied_udp --no-first-run --no-default-browser-check --disable-background-mode"
start "" "%chrome%" "--user-data-dir=%LOCALAPPDATA%\DomainRoute\Guarded" %guard% chrome://extensions/
exit /b
:missing
echo Chrome or LOCALAPPDATA was not found. No browser was opened.
pause
exit /b 1
