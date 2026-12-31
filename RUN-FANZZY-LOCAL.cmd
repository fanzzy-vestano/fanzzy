@echo off
cd /d "%~dp0"
echo Starting the Fanzzy local copy. Keep this window open while testing.
echo The local storefront and admin URLs will appear below when ready.
echo.
node scripts/start-writable-local.mjs
echo.
echo The local server has stopped. Check the message above for the cause.
pause
