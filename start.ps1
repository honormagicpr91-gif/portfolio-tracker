$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "Iniciando Mi Portafolio de Inversiones en http://127.0.0.1:8000 ..." -ForegroundColor Green
& "$Root\backend\.venv\Scripts\python.exe" -m uvicorn main:app --app-dir "$Root\backend" --host 127.0.0.1 --port 8000
