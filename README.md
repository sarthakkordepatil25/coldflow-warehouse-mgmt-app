# ColdFlow: Warehouse Management Unified Industrial Platform

### Autonomous Cold-Chain Storage, 3D Digital Twin (CG CO1-CO6), Full DSA Studio (CO1-CO5), COA Pipeline Simulator (CO1-CO4), & Big-Data IoT Analytics

[![Java 21](https://img.shields.io/badge/Java-21%20LTS-ED8B00?style=for-the-badge&logo=openjdk&logoColor=white)](https://openjdk.org/)
[![C++20](https://img.shields.io/badge/C%2B%2B-20-00599C?style=for-the-badge&logo=c%2B%2B&logoColor=white)](https://isocpp.org/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL-000000?style=for-the-badge&logo=three.js&logoColor=white)](https://threejs.org/)
[![PostgreSQL](https://img.shields.io/badge/Supabase-PostgreSQL%2017-336791?style=for-the-badge&logo=postgresql&logoColor=white)](https://supabase.com/)
[![Architecture](https://img.shields.io/badge/Architecture-Unified%20Industrial%20Platform-10b981?style=for-the-badge)](docs/TECHNICAL_DOCUMENTATION.md)
[![Academic Curriculum](https://img.shields.io/badge/Curriculum-DSA%20%7C%20COA%20%7C%20CG%20%7C%20Java-purple?style=for-the-badge)](#curriculum-matrix)

---

## ❄️ Overview

**ColdFlow Warehouse Management** is a production-ready, unified industrial web platform that integrates all four core computer science disciplines into one cohesive, hardware-accelerated system:

1. **3D Digital Twin & Advanced CG Studio (CG CO1–CO6):** Fixed-function and WebGL 3D rendering with teardrop racks, Euro-pallets, procedural carton barcode labels, sub-zero cold vapor particle emitters, autonomous AGV forklift with waypoint path ribbon, multi-camera views (Perspective, Ortho Top, Ortho Front), interactive 2D Cohen-Sutherland line clipping minimap, and a **Real-Time Dynamic Thermal Heatmap Gradient Mode** (Deep Blue &rarr; Cyan &rarr; Emerald &rarr; Amber &rarr; Crimson) driven by live zone error ($R_2$).
2. **Inventory & DSA Operations (DSA CO1–CO5):** Interactive Circular Buffer (`SensorReading[10]`), Singly/Doubly/Circular Linked Lists, Custom Dispatch Stack (LIFO) with **Undo Last Dispatch**, FIFO Alert Queue, FEFO Priority Queue (Min-Heap), **Interactive Algorithm Step Animator** (Binary Search pointers, Heap Sift swaps, Hash Table Chaining), an **Empirical Big-O Benchmark Engine** ($N=100, 1000, 10000$), and a 16-bucket Hash Table with separate chaining.
3. **COA Hardware & Pipeline Monitor (COA CO1–CO4):** Live 80386 32-bit CPU registers (`EAX`, `EBX`, `ECX`, `EDX`, `ESI`, `EFLAGS`), 64-bit ALU & shift-and-add hardware multiplication simulator, and an interactive **5-Stage Instruction Pipeline Stepper** (`IF` &rarr; `ID` &rarr; `EX` &rarr; `MEM` &rarr; `WB`) with **EX-to-EX Data Forwarding Toggle** (visually comparing 0-stall bypass vs. 2-cycle RAW bubble stalls) and Hardwired vs. Microprogrammed control signals.
4. **Java OOP & Live Output View (Java OOP CO1–CO4):** Browser-rendered replica of the native Swing `Dashboard.java`, OOP class hierarchy and runtime polymorphism inspector (`StorageZone` &rarr; `FreezerZone` / `ChillerZone` / `AmbientZone`), real-time streaming Java server log console, and an optional desktop Swing window launcher button.
5. **IoT Big-Data Environmental Analytics & Predictive Forecasting:** Real-time server-side SQL downsampling over **1,411,515 historical sensor records**, **Dual-Sensor Overlay** SVG time-series chart with interactive hover crosshairs, and **Linear Regression Thermal Drift Forecasting** predicting threshold breach risk.
6. **Real-Time Event Streaming & Executive Audit Reports:** Built-in Java 21 **Server-Sent Events (SSE)** endpoint (`/api/stream`) broadcasting live telemetry, dispatches, and alerts in real-time, plus one-click **Executive Audit Report Export** (CSV/JSON via `/api/export/audit`).

---

## 🏛️ System Architecture

ColdFlow launches as a native desktop application in Microsoft Edge App Mode (`--app`), orchestrated by an automated PowerShell process supervisor.

```mermaid
flowchart TD
    subgraph UI ["Desktop 3D Digital Twin (Edge App Mode)"]
        VIEW["Three.js WebGL 3D Warehouse Viewport"]
        HUD["Industrial Telemetry & FEFO Control Cockpit"]
        INSP["Contextual Batch & Zone Diagnostics Drawers"]
        MODAL["1.41M Sensor Big-Data Analytics Modal"]
    end

    subgraph BACKEND ["ColdFlow Java 21 Core Backend (Port 8080)"]
        SRV["Virtual-Thread Native HTTP Server"]
        API["ColdFlow REST API Gateway"]
        HEAP["FEFO Min-Heap with O(1) Index Map"]
        ZONES["Storage Zone Models (Freezer / Chiller / Ambient)"]
        COA["COA Hardware Register Bank (R0-R4)"]
    end

    subgraph NATIVE ["Thermal Engine Subsystem"]
        BRIDGE["CppBridge (Process & IPC Pipe Orchestrator)"]
        CPP["ColdFlowEngine.exe (C++20 Native Execution)"]
        TWIN["ColdFlowEngineTwin (Algorithmic Parity Twin)"]
    end

    subgraph CLOUD ["Supabase PostgreSQL 17 Cloud Database (SSL)"]
        DB["aws-0-ap-south-1.pooler.supabase.com"]
        T_BATCH["batches (Active Inventory)"]
        T_ZONE["storage_zones (Setpoints & Compressors)"]
        T_SENS["sensor_readings (1,411,515 Historical Rows)"]
    end

    UI <-->|HTTP / REST JSON & Static WebGL| BACKEND
    BACKEND <-->|Dual-Track IPC / Fallback| NATIVE
    BACKEND <-->|Encrypted JDBC SSL| CLOUD
```

---

## 🚀 Key Technical Innovations

### 1. One-Click Native Desktop Window

ColdFlow launches with a single click via `Run-ColdFlow.bat`. A native process supervisor compiles source code, verifies cloud database connectivity, starts the backend on `127.0.0.1:8080`, and launches a borderless, dedicated window via Edge App Mode. When closed, it performs a graceful shutdown with **zero orphaned background processes**.

### 2. Dual-Track C++20 Thermal Engine & Parity Twin

- **Native C++ Engine (`ColdFlowEngine.exe`):** Compiles natively and runs via IPC pipes, maintaining rolling 10-sample circular buffers, calculating thermal error deltas, and evaluating hysteresis.
- **Java Algorithmic Twin (`ColdFlowEngineTwin.java`):** An algorithmic duplicate providing identical mathematical output if host security policies (such as AppLocker/WDAC) block native execution.
- **Parity Test Harness:** An 18/18 automated test suite verifies 100% output equivalence between Java and C++.

### 3. $O(1)$ Indexed FEFO Priority Min-Heap

Perishable goods are dispatched strictly in First-Expired-First-Out order. The custom `FEFOHeap` pairs a binary min-heap with a hash map of batch IDs:

- **$O(1)$** peek for earliest-expiring batch.
- **$O(\log n)$** insert and dispatch.
- **$O(1)$** direct batch lookup for real-time 3D raycasting and pallet selection.

### 4. Big-Data IoT Downsampling (1.41 Million Records)

The warehouse includes nine IoT sensors (`SENSOR01`–`SENSOR09`) with **1,411,515 historical readings**. Rather than overloading client memory, ColdFlow uses PostgreSQL time-bucketing (`date_trunc('hour')`) to aggregate 156,000 points per sensor into 200 data points in **242 ms** (~24 KB payload), plotted live via dynamic SVG time-series charts.

### 5. Interactive Industrial 3D Visuals & AGV Automation

- Heavy-duty steel teardrop pallet racks with orange load beams and yellow safety uprights.
- Euro-pallets with realistic wooden deckboards and procedural shipping carton labels showing live batch metadata.
- Spinning overhead evaporator fan blades that accelerate when compressors activate.
- Sub-zero cold vapor particle emitters in the Freezer Zone ($-20^\circ\text{C}$).
- Autonomous Guided Vehicle (AGV) with a flashing safety strobe that navigates warehouse aisles to retrieve pallets during real FEFO dispatches.

---

## 🕹️ Quick Start Guide

### Prerequisites

- **Operating System:** Windows 10 or Windows 11 (64-bit).
- **Java:** JDK 21 LTS or higher (`javac` and `java` in your `PATH`).
- **Browser:** Microsoft Edge (built into Windows).

### Launching ColdFlow

Simply double-click the master launcher in the project root:

```cmd
Run-ColdFlow.bat
```

*Or via PowerShell:*

```powershell
.\Run-ColdFlow.ps1
```

The launcher will compile the backend, verify Supabase credentials, boot the virtual-thread server, and open the 3D Digital Twin window.

---

## 🧪 Quality Assurance & Testing

ColdFlow includes an extensive automated verification pipeline:

| Test Harness | Scope | Status |
| :--- | :--- | :--- |
| **`ColdFlowEngineParityTest`** | 18 mathematical tests comparing C++ engine & Java twin | **18/18 Passed** |
| **`FEFOHeapTest`** | Min-heap ordering, $O(1)$ index map lookup, and extraction | **Passed** |
| **`ColdFlowStage6IntegrationTest`** | End-to-end integration: JWT auth/RBAC, Health, Overview, Zones, Registers, Inbound intake, Optimistic locking, Deletion, FEFO dispatch, C++ cycles, 1.41M sensor downsampling, anomaly detection, reports, and heartbeat | **42/42 Passed (offline fallback mode)** |

To run the full Stage 6 integration test suite:

```powershell
javac -cp "Java\lib\*" -d Java\bin Java\src\coldflow\**\*.java Java\test\coldflow\*.java
java -cp "Java\bin;Java\lib\*" coldflow.ColdFlowStage6IntegrationTest
```

---

## 📁 Repository Structure

```text
ColdFlow grp project/
├── Run-ColdFlow.bat               # Single-click master Windows batch launcher
├── Run-ColdFlow.ps1               # PowerShell supervisor (compilation, health probe, Edge App Mode)
├── .env.example                   # Database environment variable template
├── .gitignore                     # Git ignore rules protecting credentials and build artifacts
├── README.md                      # Primary project portfolio README
│
├── docs/                          # Comprehensive technical documentation
│   ├── TECHNICAL_DOCUMENTATION.md # Architecture, algorithms, database schema & API spec
│   ├── PORTFOLIO_DEMO_GUIDE.md    # Step-by-step recruiter & faculty demonstration script
│   └── PROJECT_PRESENTATION.md    # Executive presentation & slide deck
│
├── Java/
│   ├── lib/
│   │   ├── postgresql-42.7.14.jar # PostgreSQL JDBC driver over SSL
│   │   └── gson-2.10.1.jar        # High-performance JSON serialization library
│   ├── src/coldflow/
│   │   ├── Main.java              # Java application entry point
│   │   ├── Batch.java             # Perishable batch domain model (Comparable by expiry)
│   │   ├── FEFOHeap.java          # O(1) indexed min-heap for FEFO logistics
│   │   ├── StorageZone.java       # Abstract storage zone domain base
│   │   ├── FreezerZone.java       # Sub-zero storage model (-20°C setpoint)
│   │   ├── ChillerZone.java       # Fresh chilled storage model (4°C setpoint)
│   │   ├── AmbientZone.java       # Dry staging storage model (25°C setpoint)
│   │   ├── RegisterBank.java      # COA simulated CPU register bank (R0-R4)
│   │   ├── CoolingALU.java        # Arithmetic Logic Unit for cooling energy
│   │   ├── CppBridge.java         # Dual-track C++ IPC orchestrator & twin fallback
│   │   ├── ColdFlowEngineTwin.java# Mathematically identical C++ twin in Java
│   │   ├── SensorAnomalyDetector.java # Z-score and limit anomaly detection
│   │   ├── database/
│   │   │   ├── DatabaseManager.java        # JDBC SSL connection provider
│   │   │   ├── BatchRepository.java        # Supabase CRUD operations for batches
│   │   │   ├── TemperatureRepository.java  # Real-time zone telemetry repository
│   │   │   └── SensorDatasetRepository.java# 1.41M sensor downsampling queries
│   │   └── server/
│   │       ├── ColdFlowServer.java         # Virtual-thread HTTP server on 8080
│   │       └── ColdFlowApiHandler.java     # REST API route dispatchers
│   └── test/coldflow/
│       ├── ColdFlowEngineParityTest.java    # 18-case C++ parity test harness
│       ├── FEFOHeapTest.java                # Min-heap verification
│       └── ColdFlowStage6IntegrationTest.java# Comprehensive 42-check Stage 6 test suite
│
├── cpp/
│   ├── ColdFlowEngine.cpp         # Native C++ thermal processing engine
│   ├── ColdFlowEngine.exe         # Precompiled 64-bit native Windows executable
│   ├── input.txt                  # IPC input contract buffer
│   └── output.txt                 # IPC output contract buffer
│
└── web/twin/                      # 3D Digital Twin Client (Zero external CDNs)
    ├── index.html                 # Industrial HUD cockpit & 3D viewport canvas
    ├── manifest.webmanifest       # PWA manifest for browser/desktop install
    ├── sw.js                      # Offline app-shell Service Worker
    ├── css/
    │   └── twin.css               # Modern industrial dark-theme responsive stylesheet
    └── js/
        ├── three.min.js           # Local Three.js WebGL 3D library
        ├── OrbitControls.js       # Local 3D camera orbit controller
        ├── platformBridge.js      # Web/PWA, Capacitor mobile & Electron desktop bridge
        ├── offlineSync.js         # Snapshot cache & conflict-aware offline mutation queue
        ├── warehouse3D.js         # Adaptive 3D industrial warehouse, racks, pallets, AGV
        └── twinController.js      # SSE telemetry, JWT auth, REST sync & 10-view UI controller
```

---

## 🌐 Universal Cross-Platform Packaging

ColdFlow operates as a shared responsive frontend and centralized Java 21 + C++20 backend across **Web/PWA**, **Android**, **iOS**, and **Windows Desktop**. All platforms share authentication (JWT + RBAC), PostgreSQL persistence, live SSE telemetry, and conflict-aware offline synchronization.

- **Web & PWA:** Automatically served at `/` by `ColdFlowServer`, or sync to `www/` via `node scripts/sync-web.mjs` for static HTTPS hosting.
- **Android (Capacitor):** Native Android wrapper in `android/` (`npm.cmd run cap:android`). Requires Android SDK (`ANDROID_HOME`) to compile APKs.
- **iOS (Capacitor):** Native Xcode wrapper in `ios/App/` (`npm run cap:ios`). Requires macOS + Xcode + CocoaPods to build IPA archives.
- **Windows Desktop:** Native Electron wrapper in `desktop-win/` (`npm.cmd run start` / `npm.cmd run dist`) alongside `Run-ColdFlow.ps1`.
- **Cloud Container Backend:** `Dockerfile` builds native `cpp/ColdFlowEngine` + Java 21 backend cleanly without bundled `.env` secrets.

See [PROJECT_AUDIT.md](PROJECT_AUDIT.md), [DEPLOYMENT.md](DEPLOYMENT.md), and [CHANGELOG.md](CHANGELOG.md) for architecture decisions, environment configuration, and signing instructions.

---

## 👥 Contributors & Academic Foundation

Developed as an integrated multidisciplinary project combining:

- **Software Engineering & Distributed Systems:** Multi-tier architecture, Virtual Threads, REST APIs, JDBC SSL pooler.
- **Data Structures & Algorithms:** Min-Heap with dual index hash map ($O(1)$ peek, $O(\log n)$ updates).
- **Systems & Hardware Architecture (COA):** C++20 sliding windows, IPC pipes, simulated Register Bank ($R_0$–$R_4$) and ALU energy computing.
- **Big-Data Engineering:** PostgreSQL server-side aggregation & downsampling across 1.41 million records.
- **Interactive Computer Graphics:** Three.js WebGL, PBR shading, particle vapor emitters, and autonomous AGV path traversal.
