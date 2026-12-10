# ColdFlow Universal Platform Deployment Guide

Building or publishing the frontend does **not** automatically deploy the centralized Java + C++ backend or provision the PostgreSQL database. Each ColdFlow subsystem should be deployed and configured independently as documented below.

---

## 1. Centralized Backend (Java 21 + C++20 Engine + PostgreSQL / Supabase)

All four clients (Web/PWA, Android, iOS, Windows Desktop) communicate over REST and SSE with one centralized Java HTTP backend. The native C++20 thermal control engine (`cpp/ColdFlowEngine` / `cpp/ColdFlowEngine.exe`) runs **server-side only** inside the backend host via `CppBridge` (with pure-Java `ColdFlowEngineTwin` fallback if the native binary is unavailable).

### Required Environment Variables

Copy `.env.example` to `.env` (never commit `.env` to Git) or inject secrets in your cloud host:

| Variable | Purpose | Production Guidance |
| :--- | :--- | :--- |
| `COLDFLOW_DB_HOST` | PostgreSQL / Supabase host | Pooler/direct TLS hostname |
| `COLDFLOW_DB_PORT` | Database port | `5432` or `6543` |
| `COLDFLOW_DB_NAME` | Database name | `postgres` |
| `COLDFLOW_DB_USER` | Database role/user | Non-privileged app role where possible |
| `COLDFLOW_DB_PASSWORD` | Database password | Required at runtime; never in frontend or source code |
| `COLDFLOW_DB_SSLMODE` | TLS enforcement | `require` |
| `COLDFLOW_SERVER_HOST` / `BIND_ADDRESS` | HTTP bind interface | `0.0.0.0` for Render/Docker/LAN; `127.0.0.1` for local desktop |
| `COLDFLOW_SERVER_PORT` / `PORT` | HTTP listen port | `8080` (Render sets `PORT` automatically) |
| `COLDFLOW_PRODUCTION` | Production route gate | `true` on Render/cloud (disables `/api/shutdown` and `/api/java/launch-swing` with `404`) |
| `COLDFLOW_AUTH_ENABLED` | Enforce JWT authentication & RBAC | `true` |
| `COLDFLOW_AUTH_SECRET` | HMAC-SHA256 JWT signing secret | 32+ character cryptographically random secret |
| `COLDFLOW_CORS_ORIGINS` | Comma-separated allowed browser origins | Include web domain, `capacitor://localhost`, `https://localhost`, `ionic://localhost` |
| `COLDFLOW_ALLOW_LOOPBACK_SHUTDOWN` | Loopback shutdown switch | `false` in cloud hosting; `true` only for local desktop launcher |
| `COLDFLOW_SIMULATION_ENABLED` | Periodic digital twin telemetry ticks | `true` (or `false` when using exclusively real hardware sensors via `/api/sensors/ingest`) |

### Container / Cloud Deployment

Build and run the Render-ready Java 21 container with the included `Dockerfile` (which excludes native OS binaries via `.dockerignore` and automatically engages `ALGORITHMIC_TWIN_FALLBACK` using `ColdFlowEngineTwin`):

```bash
docker build -t coldflow-backend:3.0.0 .
docker run -d --name coldflow-backend -p 8080:8080 --env-file .env coldflow-backend:3.0.0
```

Put ColdFlow behind an HTTPS reverse proxy (Nginx, Caddy, Cloudflare, or managed cloud ingress) with buffering disabled for Server-Sent Events on `/api/stream`.

---

## 2. Web Application & Progressive Web App (PWA)

Shared responsive assets live in `web/twin/`.

- **Included with Java backend:** `ColdFlowServer` serves `web/twin/` at `/` with proper MIME types (`application/manifest+json`, `Service-Worker-Allowed: /`, security headers).
- **Standalone static HTTPS CDN / hosting (optional):**
  1. Run `node scripts/sync-web.mjs` to populate `www/`.
  2. Deploy `www/` over HTTPS (Netlify, Vercel, Cloudflare Pages, S3 + CloudFront).
  3. Set `COLDFLOW_CORS_ORIGINS` on your backend to include the hosted web origin.
  4. Users enter the backend URL once in **Settings → Backend Connection** (or sign in directly if same-origin) and can install ColdFlow via their browser's PWA install prompt (`manifest.webmanifest` + `sw.js`).

---

## 3. Android Application (Capacitor)

Capacitor project location: `android/` (`applicationId: com.coldflow.digitaltwin`, plugins: `@capacitor/app`, `@capacitor/status-bar`, `@capacitor/splash-screen`, `@capacitor/network`, `@capacitor/local-notifications`, `@capacitor/push-notifications`).

### Sync Web Changes into Android

```powershell
npm.cmd run cap:android
```

### Build & Sign Release APK / AAB
>
> **Host Requirement:** Building APKs requires the **Android SDK** (`ANDROID_HOME`) and Android Build Tools, which are not installed on all developer workstations.

1. Open `android/` in Android Studio or configure `ANDROID_HOME` with Android SDK Platform 34+.
2. Optional Remote Push (FCM): Place your Firebase `google-services.json` into `android/app/` and set `localStorage.setItem("coldflow_push_configured", "true")` inside the app settings flow.
3. Generate a release keystore (`keytool -genkey -v ...`), configure signing in `android/app/build.gradle` (via untracked `keystore.properties` or CI secrets), and run:

   ```bash
   cd android
   ./gradlew assembleRelease
   # Or Google Play bundle:
   ./gradlew bundleRelease
   ```

4. Output APK: `android/app/build/outputs/apk/release/app-release.apk`.
5. Launch on device or emulator (`http://10.0.2.2:8080` connects to a local Java backend running on the host machine; use your HTTPS domain in **Settings → Backend Connection** for remote sync).

---

## 4. iOS Application (Capacitor)

Capacitor Xcode project location: `ios/App/` (`CFBundleDisplayName: ColdFlow`, safe-area CSS insets, iPad orientation support, `NSAllowsLocalNetworking`, APNs delegate hooks in `AppDelegate.swift`).

### Sync Web Changes into iOS

```bash
npm run cap:ios
```

### Build & Sign iOS App (macOS Required)
>
> **Host Requirement:** Compiling and signing iOS `.ipa` archives requires **macOS, Xcode, and CocoaPods** (`pod install`).

1. On a Mac, run:

   ```bash
   cd ColdFlow-Digital-Twin-main
   npm install
   npm run sync:web
   npx cap sync ios
   cd ios/App && pod install
   ```

2. Open `ios/App/App.xcworkspace` in Xcode.
3. Select your Apple Developer Team & unique Bundle Identifier (`com.coldflow.digitaltwin`).
4. Enable **Signing & Capabilities → Push Notifications** and **Background Modes → Remote notifications** (if APNs remote push is configured with your Apple Push certificate/key).
5. Build for Simulator or Archive (**Product → Archive**) for TestFlight / App Store distribution.

---

## 5. Windows Desktop Application (`desktop-win/` Electron & Launcher)

Windows packaging lives in `desktop-win/` (alongside the standalone PowerShell/Swing launcher `Run-ColdFlow.ps1` / `Run-ColdFlow.bat`).

### Features

- Independent native resizable window (`minWidth: 960`, `minHeight: 640`) with zero browser URL/tab bar.
- Multi-resolution `desktop-win/assets/icon.ico` (`16x16`, `32x32`, `48x48`, `256x256`).
- Context-isolated preload bridge (`preload.js`) + OS notifications.
- Automatic local Java backend supervision when running locally, plus remote URL override via Settings or `COLDFLOW_BACKEND_URL`.

### Build Commands

```powershell
cd desktop-win
npm.cmd install
npm.cmd run dist
```

Outputs generated in `desktop-win/dist/`:

- NSIS Installer (`ColdFlow-3.0.0-win-x64-setup.exe`)
- Portable Executable (`ColdFlow-3.0.0-win-x64-portable.exe`)
