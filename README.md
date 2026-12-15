# Portfolio Tracker — Cartera de Inversiones

Aplicación web local para registrar, gestionar y analizar tu cartera de inversiones con cotizaciones de mercado, cálculo de rendimiento ponderado en el tiempo (TWR) y comparación interactiva frente al S&P 500 u otros índices.

## Funcionalidades

- **Registro de operaciones**: Compras, ventas, dividendos, depósitos y retiros guardados localmente en SQLite (`backend/data/portfolio.db`).
- **Cotizaciones y actualización automática**: Datos vía Yahoo Finance sin API key, con soporte opcional para Finnhub API Key (acciones de EE. UU. en tiempo real) configurable desde Ajustes.
- **Gráficas comparativas**: Evolución porcentual (TWR) frente a S&P 500 (`^GSPC`), NASDAQ (`^IXIC`), Dow Jones (`^DJI`), Russell 2000 (`^RUT`), IPC México (`^MXX`), Bitcoin (`BTC-USD`) o cualquier ticker personalizado, en periodos `1D`, `1S`, `1M`, `3M`, `6M`, `YTD`, `1A`, `5A` y `Todo`.
- **Detalle por acción**: Haz clic en cualquier activo para ver su gráfica comparativa vs S&P 500, tu costo promedio y tus movimientos en ese ticker.

## Cómo iniciar

Desde PowerShell en la carpeta del proyecto:

```powershell
.\start.ps1
```

O manualmente:

```powershell
.\backend\.venv\Scripts\python.exe -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Luego abre en tu navegador: `http://127.0.0.1:8000`
