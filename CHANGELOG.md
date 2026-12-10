# Changelog

## [3.0.0] - 2026-12-10

### Added

- **Project Audit (`PROJECT_AUDIT.md`):** Complete architectural inventory across Java backend, C++ engine, Three.js twin, COA/DSA modules, and PostgreSQL schema.
- **Security & Auth (`ConfigManager`, `AuthManager`, `OperationsRepository`):**
  - Removed hardcoded database credentials from source/scripts in favor of `.env` + environment variables (`.env.example` template added).
  - Implemented PBKDF2-HMAC-SHA256 user password hashing, HMAC-SHA256 JWT tokens, RBAC (`VIEWER`, `OPERATOR`, `ADMIN`), 60s one-time SSE tickets, initial admin registration endpoint, and persisted `coldflow_users`, `dispatch_history`, and `alert_events` tables.
  - Added idempotent mutation tracking (`X-Client-Mutation-Id` / `clientMutationId`), `409 Conflict` detection on stale optimistic updates (`expectedQuantity`), `/api/overview`, `/api/zones/target`, `/api/inventory/sync`, `/api/dispatches`, `/api/sensors/ingest`, and `/api/reports/summary`.
- **Responsive Industrial SaaS UI & PWA (`web/twin/`):**
  - 10-section desktop sidebar + mobile bottom navigation bar + slide-over navigation drawer with iOS/Android safe-area inset handling.
  - Progressive Web App (`manifest.webmanifest`, `sw.js`, custom multi-size PNG/SVG icons & splash artwork) with app-shell offline caching and install prompt integration.
  - Conflict-aware offline snapshot + queued mutation engine (`offlineSync.js`) and unified native bridge (`platformBridge.js`).
  - Adaptive Three.js 3D Digital Twin (`warehouse3D.js`) with `auto`/`high`/`balanced`/`eco` profiles, `ResizeObserver`, touch orbit/pinch-pan support, throttled CO5 minimap, and pulsing thermal alert indicators.
  - Explicit telemetry data provenance (`HARDWARE_SENSOR`, `DIGITAL_TWIN_SIMULATION`, `HISTORICAL_DATABASE`, `LOCAL_CSV_PREPROCESSED`, `SIMULATED_FALLBACK`) across UI and API headers.
- **Cross-Platform Native Targets:**
  - Capacitor Android (`android/`) and iOS (`ios/`) projects configured with `@capacitor/app`, `status-bar`, `splash-screen`, `network`, `local-notifications`, `push-notifications`, branded app icons/splashes, Android network security config, and iOS ATS/APNs hooks.
  - Electron Windows desktop wrapper (`desktop-win/`) with custom multi-res `.ico`, native window lifecycle, OS notifications, and NSIS/portable packaging.
  - Multi-stage `Dockerfile`, `.dockerignore`, and `DEPLOYMENT.md` deployment documentation.

### Fixed

- Compact single-line SSE JSON serialization (`sseGson`) preventing malformed `EventSource` JSON chunks on multi-line telemetry frames.
- Full `1,411,515`-row CSV sensor parsing fix in `SensorDatasetRepository` using `split(";", -1)` when trailing humidity fields are empty.
- Mobile header spacing and 3D HUD overlay wrapping on `390px` viewports.
