@echo off
rem Chay web 24/7 qua Task Scheduler (khong can cua so). Nhat ky ghi vao data\server.log
cd /d "%~dp0"
set TRUST_PROXY=1
"C:\Program Files\nodejs\node.exe" server.js >> data\server.log 2>&1
