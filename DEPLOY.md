# Guía de Despliegue Gratis en la Nube (Laptop + iPhone + Android)

Esta guía deja tu aplicación publicada en internet **gratis (\$0 USD/mes)** con:
- **Render** (servidor web HTTPS 24/7)
- **Neon** (base de datos PostgreSQL gratis y persistente para que nunca se pierdan las operaciones)
- **Carteras separadas por usuario** protegidas con contraseña y código de invitación privado
- **PWA instalable** en el celular de tu hermana y en tu laptop

---

## Paso 1: Crear la base de datos PostgreSQL gratis en Neon (2 minutos)

1. Entra a [https://neon.tech](https://neon.tech) y crea una cuenta gratis (puedes iniciar sesión con GitHub o Google).
2. Crea un proyecto nuevo (por ejemplo `portafolio-familiar`).
3. En el panel principal haz clic en **Connect** y copia la cadena de conexión (`Connection string`). Se ve algo así:
   ```text
   postgresql://usuario:clave@ep-xxxxx.us-east-2.aws.neon.tech/neondb?sslmode=require
   ```
4. Guárdala: ese será tu valor de `DATABASE_URL`.

---

## Paso 2: Subir el proyecto a un repositorio privado de GitHub (2 minutos)

1. Entra a [https://github.com/new](https://github.com/new) y crea un repositorio **Private** llamado `portfolio-tracker`.
2. Desde PowerShell dentro de la carpeta del proyecto (`C:\Users\hp\.gemini\antigravity\scratch\portfolio-tracker`):
   ```powershell
   git init
   git add .
   git commit -m "Portafolio multi-usuario estilo Robinhood listo para nube"
   git branch -M main
   git remote add origin https://github.com/TU-USUARIO/portfolio-tracker.git
   git push -u origin main
   ```
   *(El archivo `.gitignore` ya excluye `.venv`, `node_modules` y tu base SQLite local.)*

---

## Paso 3: Publicar gratis en Render (3 minutos)

1. Entra a [https://render.com](https://render.com) e inicia sesión con tu cuenta de GitHub.
2. Haz clic en **New + → Web Service** (o **Blueprint** para detectar `render.yaml` automáticamente).
3. Selecciona tu repositorio privado `portfolio-tracker`:
   - **Runtime:** `Docker`
   - **Instance Type:** `Free`
   - **Health Check Path:** `/api/health`
4. En la sección **Environment Variables**, agrega estas 2 variables:
   - `DATABASE_URL` = *(pega tu Connection String de Neon del Paso 1)*
   - `INVITE_CODE` = *(inventa una clave secreta familiar, ej. `familia-2026`; nadie sin esta clave podrá registrarse)*
5. Haz clic en **Create Web Service**. Render compilará el frontend + backend en ~3 minutos y te dará tu link seguro HTTPS, por ejemplo:
   `https://portafolio-inversiones.onrender.com`

---

## Paso 4: Crear la cartera de tu hermana (y la tuya)

1. Abre tu link HTTPS en el navegador.
2. Crea la cuenta de tu hermana (ej. Nombre: `Cartera de Sofía`, Usuario: `sofia`, Contraseña + tu `INVITE_CODE`).
3. Haz clic en **Importar** y sube su archivo Excel o CSV actual (con eso queda cargada su cartera real con splits automáticos, mapa de calor y gráfica vs S&P 500).
4. Para crear tu propia cartera separada: pulsa **Salir** (arriba a la derecha) → **Crear cuenta**, ingresa tu usuario y el mismo `INVITE_CODE`. Ambas carteras quedan **100% independientes**.

---

## Paso 5: Instalarla como App en el celular de tu hermana

### En iPhone (Safari):
1. Abre el link en **Safari** e inicia sesión con su usuario.
2. Toca el botón **Compartir** (cuadro con flecha hacia arriba).
3. Elige **Agregar a pantalla de inicio** → **Agregar**.
4. Listo: aparecerá con su ícono verde de **Portafolio** y abrirá en pantalla completa como una app nativa.

### En Android (Chrome):
1. Abre el link en **Chrome** e inicia sesión.
2. Toca el menú de los tres puntos (`⋮`) → **Instalar aplicación** (o **Agregar a la pantalla principal**).
3. Listo: queda instalada como app en su celular y siempre sincronizada con su laptop.

---

> **Nota sobre el plan gratuito de Render:** si pasan 15 minutos sin que nadie abra la app, Render la pone en reposo y la siguiente vez tarda ~25 segundos en despertar (sin perder ningún dato porque todo vive en Neon). Si más adelante quieren que abra instantáneo 24/7 sin pausas, pueden cambiar el plan a Starter (~\$7/mes en Render o ~\$5/mes en Railway).
