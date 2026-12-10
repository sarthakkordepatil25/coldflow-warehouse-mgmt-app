/**
 * ColdFlow Warehouse Management | Unified Production Controller
 * Orchestrates all 4 academic subjects:
 * - Computer Graphics (CO1-CO6) 3D Studio & 2D Minimap Clipping
 * - Data Structures & Algorithms (CO1-CO5) Operations & Benchmarking
 * - Computer Organization & Architecture (CO1-CO4) Hardware & Pipeline
 * - Java OOP Live Output Mirror & Real-Time Server Logs
 * - IoT Sensor Big-Data Analytics (1.41M Records)
 */

class TwinController {
  showToast(message, type = "info") {
    let container = document.getElementById("coldflow-toast-container");
    if (!container) {
      container = document.createElement("div");
      container.id = "coldflow-toast-container";
      container.className = "coldflow-toast-container";
      document.body.appendChild(container);
    }
    const toast = document.createElement("div");
    toast.className = `coldflow-toast toast-${type}`;
    const text = document.createElement("span");
    text.textContent = String(message || "");
    const close = document.createElement("button");
    close.textContent = "×";
    close.style.cssText = "background:none;border:none;color:inherit;font-size:16px;cursor:pointer;padding:0 2px;line-height:1;";
    close.onclick = () => toast.remove();
    toast.appendChild(text);
    toast.appendChild(close);
    container.appendChild(toast);
    setTimeout(() => {
      if (toast.parentNode) toast.remove();
    }, 4500);
  }

  constructor() {
    this.warehouse = null;
    this.zonesData = [];
    this.inventoryData = [];
    this.nextFefoBatch = null;

    this.selectedBatch = null;
    this.selectedZone = null;
    this.selectedSensorId = "SENSOR01";
    this.secondarySensorId = "none";
    this.activeTab = "studio";
    this.dllDirection = "forward";
    this.heatmapMode = false;
    this.animState = null;
    this.pipelineCycle = 1;

    // Simulation cycle history (Initial 14 baseline cycles matching visual reference)
    this.simCycleCounter = 14;
    const baseCycles = [
      { f: -19.65, c: 4.35, a: 25.35 },
      { f: -19.60, c: 4.40, a: 25.40 },
      { f: -19.70, c: 4.30, a: 25.30 },
      { f: -19.65, c: 4.35, a: 25.35 },
      { f: -19.62, c: 4.38, a: 25.32 },
      { f: -19.68, c: 4.32, a: 25.38 },
      { f: -19.64, c: 4.36, a: 25.34 },
      { f: -19.66, c: 4.34, a: 25.36 },
      { f: -19.63, c: 4.37, a: 25.33 },
      { f: -19.67, c: 4.33, a: 25.37 },
      { f: -19.65, c: 4.35, a: 25.35 },
      { f: -19.62, c: 4.38, a: 25.32 },
      { f: -19.66, c: 4.34, a: 25.36 },
      { f: -19.65, c: 4.35, a: 25.35 }
    ];
    this.tempHistory = baseCycles.map((b, i) => ({
      cycle: i + 1,
      freezer: b.f,
      chiller: b.c,
      ambient: b.a
    }));

    this.init();
  }

  async init() {
    window.controller = this;

    // 1. Initialize 3D Warehouse
    const viewport = document.getElementById("warehouse-viewport");
    this.warehouse = new Warehouse3D(viewport, (item) => this.handle3DSelection(item));

    // 2. Setup Lifecycle (Heartbeat) & SSE Real-time streaming
    this.setupLifecycle();
    this.initEventStream();

    // 3. Setup User Event Handlers
    this.setupEventListeners();

    // Render initial chart and tables
    this.renderTemperatureMonitoringChart();

    // 4. Initial Simulators Setup
    this.initDsaAnimator();
    this.initPipelineStepper();

    // 5. Initial Live Data Fetch
    await this.fetchHealth();
    await this.fetchZones();
    await this.fetchInventory();
    await this.fetchDsaState();
    await this.fetchCoaState();
    await this.fetchJavaLogs();
    await this.fetchAlerts();

    // 6. Polling Fallback (every 3s)
    setInterval(() => this.pollLiveState(), 3000);
  }

  setupLifecycle() {
    setInterval(() => {
      fetch("/api/heartbeat", { method: "POST" }).catch(() => {});
    }, 2000);
  }

  setupEventListeners() {
    // 1. Workspace Tab Switching
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const tab = e.currentTarget.dataset.tab;
        this.switchTab(tab);
      });
    });

    // 2. Top Bar Actions
    document.getElementById("btn-dispatch-fefo")?.addEventListener("click", () => this.dispatchFefoBatch());
    document.getElementById("btn-undo-dispatch")?.addEventListener("click", () => this.undoLastDispatch());
    document.getElementById("btn-view-inventory")?.addEventListener("click", () => this.openInventoryModal());
    document.getElementById("inventory-modal-search")?.addEventListener("input", () => this.renderInventoryModalTable());
    document.getElementById("inventory-modal-zone")?.addEventListener("change", () => this.renderInventoryModalTable());
    document.getElementById("modal-inventory-list")?.addEventListener("click", (e) => {
      if (e.target.id === "modal-inventory-list") e.target.style.display = "none";
    });
    document.getElementById("btn-add-batch")?.addEventListener("click", () => this.openAddBatchModal());
    document.getElementById("select-zone-name")?.addEventListener("change", () => this.updateInboundCapacityBanner());
    document.getElementById("btn-alert-center")?.addEventListener("click", () => this.toggleAlertCenter());
    document.getElementById("btn-close-alert-drawer")?.addEventListener("click", () => {
      const d = document.getElementById("alert-center-drawer");
      if (d) d.style.display = "none";
    });
    document.getElementById("btn-ack-all-alerts")?.addEventListener("click", () => this.acknowledgeAlert(null, true));
    document.getElementById("btn-cycle-sim")?.addEventListener("click", () => this.triggerSimulationCycle());
    document.getElementById("btn-export-audit")?.addEventListener("click", () => {
      window.open("/api/export/audit?format=csv", "_blank");
    });
    document.getElementById("btn-toggle-heatmap")?.addEventListener("click", (e) => {
      this.heatmapMode = !this.heatmapMode;
      this.warehouse.toggleHeatmap(this.heatmapMode);
      e.currentTarget.classList.toggle("active", this.heatmapMode);
    });

    // 3. Camera Presets & Projections
    document.querySelectorAll(".camera-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        document.querySelectorAll(".camera-btn").forEach((b) => b.classList.remove("active"));
        e.currentTarget.classList.add("active");
        const view = e.currentTarget.dataset.view;
        const preset = e.currentTarget.dataset.camera;
        if (view) {
          this.warehouse.setViewMode(view);
        } else if (preset) {
          this.switchCameraPreset(preset);
        }
      });
    });

    // 4. Global Keyboard Shortcuts (CO4 Views & CO5 Clipping)
    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
      const key = e.key.toLowerCase();
      if (key === "p") {
        this.warehouse.setViewMode("perspective");
        this.updateCameraBtnActive("perspective");
      } else if (key === "t") {
        this.warehouse.setViewMode("ortho-top");
        this.updateCameraBtnActive("ortho-top");
      } else if (key === "f") {
        this.warehouse.setViewMode("ortho-front");
        this.updateCameraBtnActive("ortho-front");
      } else if (key === "c") {
        this.toggleMinimapClipping();
      }
    });

    // 5. CG Studio Controls Panel
    document.getElementById("btn-open-cg-panel")?.addEventListener("click", () => {
      const panel = document.getElementById("cg-controls-panel");
      if (panel) panel.style.display = panel.style.display === "none" ? "block" : "none";
    });
    document.getElementById("btn-close-cg-panel")?.addEventListener("click", () => {
      const panel = document.getElementById("cg-controls-panel");
      if (panel) panel.style.display = "none";
    });

    // CO2 Transform Sliders
    const updateTransforms = () => {
      const target = document.getElementById("cg-transform-target")?.value || "agv";
      const tx = parseFloat(document.getElementById("slider-tx")?.value || 0);
      const tz = parseFloat(document.getElementById("slider-tz")?.value || 0);
      const ry = parseFloat(document.getElementById("slider-ry")?.value || 0);
      const s = parseFloat(document.getElementById("slider-s")?.value || 1.0);

      document.getElementById("val-tx").textContent = tx.toFixed(1);
      document.getElementById("val-tz").textContent = tz.toFixed(1);
      document.getElementById("val-ry").textContent = ry.toFixed(0);
      document.getElementById("val-s").textContent = s.toFixed(2);

      this.warehouse.setTransformTarget(target);
      this.warehouse.applyTransform(tx, tz, ry, s);
    };

    ["slider-tx", "slider-tz", "slider-ry", "slider-s"].forEach((id) => {
      document.getElementById(id)?.addEventListener("input", updateTransforms);
    });
    document.getElementById("cg-transform-target")?.addEventListener("change", updateTransforms);

    // CO5 Minimap Clipping Toggle
    document.getElementById("btn-toggle-clip-minimap")?.addEventListener("click", () => this.toggleMinimapClipping());

    // CO6 Lighting Sliders
    document.getElementById("slider-ambient-light")?.addEventListener("input", (e) => {
      this.warehouse.setAmbientIntensity(e.target.value);
    });
    document.getElementById("slider-spot-light")?.addEventListener("input", (e) => {
      this.warehouse.setSpotIntensity(e.target.value);
    });
    document.getElementById("chk-shadows")?.addEventListener("change", (e) => {
      this.warehouse.toggleShadows(e.target.checked);
    });
    document.getElementById("chk-wireframe")?.addEventListener("change", (e) => {
      this.warehouse.toggleWireframe(e.target.checked);
    });

    // 6. DSA Studio Controls
    document.getElementById("btn-refresh-dsa")?.addEventListener("click", () => this.fetchDsaState());
    document.getElementById("btn-dsa-undo")?.addEventListener("click", () => this.undoLastDispatch());
    document.getElementById("btn-dll-forward")?.addEventListener("click", () => {
      this.dllDirection = "forward";
      this.renderDll();
    });
    document.getElementById("btn-dll-backward")?.addEventListener("click", () => {
      this.dllDirection = "backward";
      this.renderDll();
    });
    document.getElementById("btn-run-search-compare")?.addEventListener("click", () => this.runSearchCompare());
    document.querySelectorAll(".btn-sort").forEach((btn) => {
      btn.addEventListener("click", (e) => this.runSort(e.currentTarget.dataset.sort));
    });
    document.getElementById("btn-hash-lookup")?.addEventListener("click", () => this.runHashLookup());

    // DSA Step Animator & Big-O Benchmark Controls
    document.getElementById("btn-anim-play")?.addEventListener("click", () => this.playAlgorithmAnimation());
    document.getElementById("btn-anim-pause")?.addEventListener("click", () => this.pauseAlgorithmAnimation());
    document.getElementById("btn-anim-step")?.addEventListener("click", () => this.stepAlgorithmAnimation());
    document.getElementById("btn-anim-reset")?.addEventListener("click", () => this.resetAlgorithmAnimation());
    document.getElementById("anim-algo-select")?.addEventListener("change", () => this.resetAlgorithmAnimation());
    document.getElementById("btn-run-big-o")?.addEventListener("click", () => this.runBigOBenchmark());

    // 7. COA Hardware Controls
    document.getElementById("btn-refresh-coa")?.addEventListener("click", () => this.fetchCoaState());
    document.getElementById("btn-pipeline-step")?.addEventListener("click", () => this.stepPipelineCycle());
    document.getElementById("btn-pipeline-reset")?.addEventListener("click", () => this.resetPipelineCycles());
    document.getElementById("chk-data-forwarding")?.addEventListener("change", () => this.renderPipelineTable());

    // 8. Java OOP Controls
    document.getElementById("btn-launch-swing-desktop")?.addEventListener("click", () => this.launchSwingDesktop());
    document.getElementById("btn-clear-logs")?.addEventListener("click", () => {
      const consoleEl = document.getElementById("java-log-console");
      if (consoleEl) consoleEl.innerHTML = "";
    });

    // 9. IoT Analytics Controls
    document.getElementById("analytics-sensor-select")?.addEventListener("change", (e) => {
      this.selectedSensorId = e.target.value;
      this.loadAnalytics();
    });
    document.getElementById("analytics-sensor-select-2")?.addEventListener("change", (e) => {
      this.secondarySensorId = e.target.value;
      this.loadAnalytics();
    });
    document.getElementById("btn-analytics-focus-3d")?.addEventListener("click", () => {
      this.switchTab("studio");
      if (this.selectedSensorId) this.warehouse.highlightSensor(this.selectedSensorId);
    });

    // 10. Modals & Forms
    document.querySelectorAll(".modal-close").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".modal-overlay").forEach((m) => (m.style.display = "none"));
        const drawer = document.getElementById("batch-inspector-drawer");
        if (drawer) drawer.style.display = "none";
        const zoneDrawer = document.getElementById("zone-inspector-drawer");
        if (zoneDrawer) zoneDrawer.style.display = "none";
      });
    });
    document.getElementById("form-add-batch")?.addEventListener("submit", (e) => this.submitAddBatch(e));

    // Batch Inspector Buttons
    document.getElementById("btn-inspect-dispatch")?.addEventListener("click", () => {
      if (this.selectedBatch) this.dispatchSpecificBatch(this.selectedBatch.batchId);
    });
    document.getElementById("btn-inspect-focus")?.addEventListener("click", () => {
      if (this.selectedBatch) this.warehouse.highlightBatch(this.selectedBatch.batchId);
    });
    document.getElementById("btn-inspect-edit-qty")?.addEventListener("click", () => {
      if (this.selectedBatch) this.editBatchQuantity(this.selectedBatch.batchId);
    });
    document.getElementById("btn-inspect-delete")?.addEventListener("click", () => {
      if (this.selectedBatch) this.deleteSpecificBatch(this.selectedBatch.batchId);
    });
  }

  switchTab(tabName) {
    this.activeTab = tabName;
    document.querySelectorAll(".tab-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tabName);
    });
    document.querySelectorAll(".workspace-view").forEach((view) => {
      view.classList.toggle("active", view.id === `view-${tabName}`);
    });

    if (tabName === "studio") {
      this.warehouse.onWindowResize();
    } else if (tabName === "dsa") {
      this.fetchDsaState();
    } else if (tabName === "coa") {
      this.fetchCoaState();
    } else if (tabName === "java") {
      this.fetchJavaLogs();
      this.renderJavaDashboard();
    } else if (tabName === "analytics") {
      this.loadAnalytics();
    }
  }

  updateCameraBtnActive(viewName) {
    document.querySelectorAll(".camera-btn[data-view]").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === viewName);
    });
  }

  toggleMinimapClipping() {
    this.warehouse.clippingEnabled = !this.warehouse.clippingEnabled;
    const badge = document.getElementById("minimap-outcode-badge");
    if (badge) {
      badge.textContent = this.warehouse.clippingEnabled ? "Clip: ACTIVE" : "Clip: OFF";
      badge.style.color = this.warehouse.clippingEnabled ? "var(--emerald)" : "var(--rose)";
    }
  }

  initEventStream() {
    try {
      this.eventSource = new EventSource("/api/stream");
      this.eventSource.addEventListener("connected", (e) => {
        const data = JSON.parse(e.data);
        console.log("ColdFlow SSE Connected:", data);
        const liveIndicator = document.getElementById("connection-status-dot") || document.getElementById("db-status-dot");
        if (liveIndicator) liveIndicator.style.background = "var(--emerald)";
      });

      this.eventSource.addEventListener("telemetry", (e) => {
        const data = JSON.parse(e.data);
        if (data.zones) {
          this.zonesData = data.zones;
          this.renderZoneCards();
          this.warehouse.updateZoneTemperatures(this.zonesData);
          if (this.selectedZone) {
            const updated = this.zonesData.find((z) => z.zoneName === this.selectedZone.zoneName);
            if (updated) this.renderZoneInspector(updated);
          }
        }
        if (data.batchCount !== undefined) {
          const countBadge = document.getElementById("batch-count-badge");
          if (countBadge) countBadge.textContent = data.batchCount;
        }
        if (data.stackDepth !== undefined) {
          const stackBadge = document.getElementById("stack-depth-badge");
          if (stackBadge) stackBadge.textContent = data.stackDepth;
          const dsaDepth = document.getElementById("dsa-stack-depth");
          if (dsaDepth) dsaDepth.textContent = data.stackDepth;
        }
        if (data.activeAlerts) {
          this.renderAlertsList(data.activeAlerts);
        }
      });

      this.eventSource.addEventListener("thermal_breach", (e) => {
        const data = JSON.parse(e.data);
        console.warn("SSE Thermal Breach Received:", data);
        this.warehouse.triggerThermalBreach(data.zoneName);
        this.fetchZones();
      });

      this.eventSource.addEventListener("inventory_dispatch", () => {
        this.fetchInventory();
        this.fetchDsaState();
      });

      this.eventSource.addEventListener("inventory_undo", () => {
        this.fetchInventory();
        this.fetchDsaState();
      });

      this.eventSource.onerror = (err) => {
        console.warn("SSE stream disconnected; will reconnect automatically.", err);
      };
    } catch (err) {
      console.warn("SSE initialization failed, fallback to polling:", err);
    }
  }

  renderAlertsList(alerts) {
    const container = document.getElementById("dsa-alert-items");
    if (!container || !alerts) return;
    container.innerHTML = "";
    alerts.forEach((alert) => {
      const div = document.createElement("div");
      div.style.padding = "4px 0";
      div.style.borderBottom = "1px solid rgba(255,255,255,0.05)";
      div.style.color = alert.includes("breach") || alert.includes("CRITICAL") ? "var(--rose)" : "var(--amber)";
      div.textContent = alert;
      container.appendChild(div);
    });
  }

  async pollLiveState() {
    await this.fetchHealth();
    await this.fetchZones();
    await this.fetchInventory();
    await this.fetchAlerts();

    if (this.activeTab === "dsa") {
      await this.fetchDsaState();
    } else if (this.activeTab === "coa") {
      await this.fetchCoaState();
    } else if (this.activeTab === "java") {
      await this.fetchJavaLogs();
      this.renderJavaDashboard();
    }
  }

  async fetchHealth() {
    try {
      const res = await fetch("/api/health");
      const data = await res.json();
      const dot = document.getElementById("db-status-dot");
      const label = document.getElementById("db-status-label");
      if (dot && label) {
        if (data.databaseConnected) {
          dot.className = "status-dot";
          label.textContent = "Supabase: Connected";
        } else {
          dot.className = "status-dot critical";
          label.textContent = "Supabase: Offline";
        }
      }

      const engineLabel = document.getElementById("cpp-engine-label");
      if (engineLabel && data.cppEngineMode) {
        engineLabel.textContent = data.cppEngineMode;
      }

      const stackBadge = document.getElementById("stack-depth-badge");
      if (stackBadge && data.dispatchStackDepth !== undefined) {
        stackBadge.textContent = data.dispatchStackDepth;
      }
    } catch (err) {
      console.warn("Health error:", err);
    }
  }

  async fetchZones() {
    try {
      const res = await fetch("/api/zones");
      this.zonesData = await res.json();
      this.renderZoneCards();
      this.warehouse.updateZoneTemperatures(this.zonesData);
      if (this.selectedZone) {
        const updated = this.zonesData.find((z) => z.zoneName === this.selectedZone.zoneName);
        if (updated) this.renderZoneInspector(updated);
      }
    } catch (err) {
      console.warn("Zones error:", err);
    }
  }

  async fetchInventory() {
    try {
      const res = await fetch("/api/inventory");
      this.inventoryData = await res.json();

      const sorted = [...this.inventoryData].sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate));
      const now = new Date();
      this.nextFefoBatch = sorted.find((b) => new Date(b.expiryDate) >= now && b.quantity > 0) || sorted[0] || null;

      this.renderInventoryList();
      this.warehouse.syncBatches(this.inventoryData, this.nextFefoBatch?.batchId);

      const countBadge = document.getElementById("batch-count-badge");
      if (countBadge) countBadge.textContent = this.inventoryData.length;

      const unitsCount = document.getElementById("total-units-count");
      if (unitsCount) {
        const total = this.inventoryData.reduce((sum, b) => sum + (b.quantity || 0), 0);
        unitsCount.textContent = total.toLocaleString();
      }
    } catch (err) {
      console.warn("Inventory error:", err);
    }
  }

  renderZoneCards() {
    // 1. Update the top 3 visual telemetry cards (Freezer, Chiller, Ambient)
    const updateZoneCap = (key, z) => {
      const capText = document.getElementById(`telemetry-${key}-cap-text`);
      const capBar = document.getElementById(`telemetry-${key}-cap-bar`);
      if (!capText || !capBar || z.usedUnits === undefined) return;
      const pct = Math.min(100, Math.max(0, z.occupancyPercent || 0));
      capText.textContent = `${z.usedUnits}/${z.maxCapacity} (${pct}%)`;
      capBar.style.width = `${pct}%`;
      capBar.style.background = pct >= 90 ? "#f43f5e" : (pct >= 75 ? "#f59e0b" : (key === "freezer" ? "#38bdf8" : key === "chiller" ? "#10b981" : "#f43f5e"));
    };

    const fz = this.zonesData.find((z) => z.zoneName === "Freezer");
    const ch = this.zonesData.find((z) => z.zoneName === "Chiller");
    const am = this.zonesData.find((z) => z.zoneName === "Ambient");

    if (fz) {
      const tgt = document.getElementById("telemetry-freezer-target");
      const cur = document.getElementById("telemetry-freezer-current");
      const stat = document.getElementById("telemetry-freezer-status");
      if (tgt) tgt.textContent = `${fz.targetTemperature.toFixed(1)} °C`;
      if (cur) cur.textContent = `${fz.currentTemperature.toFixed(2)} °C`;
      if (stat) {
        stat.textContent = fz.status;
        stat.className = fz.status === "CRITICAL" ? "status-critical" : fz.status === "WARNING" ? "status-warning" : "status-normal";
      }
      updateZoneCap("freezer", fz);
    }

    if (ch) {
      const tgt = document.getElementById("telemetry-chiller-target");
      const cur = document.getElementById("telemetry-chiller-current");
      const stat = document.getElementById("telemetry-chiller-status");
      if (tgt) tgt.textContent = `${ch.targetTemperature.toFixed(1)} °C`;
      if (cur) cur.textContent = `${ch.currentTemperature.toFixed(2)} °C`;
      if (stat) {
        stat.textContent = ch.status;
        stat.className = ch.status === "CRITICAL" ? "status-critical" : ch.status === "WARNING" ? "status-warning" : "status-normal";
      }
      updateZoneCap("chiller", ch);
    }

    if (am) {
      const tgt = document.getElementById("telemetry-ambient-target");
      const cur = document.getElementById("telemetry-ambient-current");
      const stat = document.getElementById("telemetry-ambient-status");
      if (tgt) tgt.textContent = `${am.targetTemperature.toFixed(1)} °C`;
      if (cur) cur.textContent = `${am.currentTemperature.toFixed(2)} °C`;
      if (stat) {
        stat.textContent = am.status;
        stat.className = am.status === "CRITICAL" ? "status-critical" : am.status === "WARNING" ? "status-warning" : "status-normal";
      }
      updateZoneCap("ambient", am);
    }

    this.renderCoaEnergyCard();

    // 2. Update real-time SVG chart history
    if (fz && ch && am && this.tempHistory.length > 0) {
      this.tempHistory[this.tempHistory.length - 1] = {
        cycle: this.simCycleCounter,
        freezer: fz.currentTemperature,
        chiller: ch.currentTemperature,
        ambient: am.currentTemperature
      };
      this.renderTemperatureMonitoringChart();
      this.updateCoaControlRegisters(fz, ch, am);
    }
  }

  renderTemperatureMonitoringChart() {
    const svg = document.getElementById("live-temp-chart-svg");
    if (!svg) return;

    const W = 600;
    const H = 160;
    const padL = 40;
    const padR = 20;
    const padT = 15;
    const padB = 26;

    const chartW = W - padL - padR;
    const chartH = H - padT - padB;

    // Y scale: -25 to 30
    const minT = -25;
    const maxT = 30;
    const rangeT = maxT - minT; // 55
    const getY = (t) => padT + ((maxT - t) / rangeT) * chartH;

    const data = this.tempHistory;
    const N = data.length;
    const getX = (idx) => padL + (N > 1 ? (idx / (N - 1)) * chartW : chartW / 2);

    let html = "";

    // 1. Horizontal grid lines & Y labels (-25 to 30 in 5C steps)
    const yTicks = [30, 25, 20, 15, 10, 5, 0, -5, -10, -15, -20, -25];
    yTicks.forEach((tick) => {
      const y = getY(tick);
      html += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(255, 255, 255, 0.07)" stroke-width="1"/>`;
      html += `<text x="${padL - 6}" y="${y + 3.5}" fill="#64748b" font-size="9" text-anchor="end" font-family="monospace">${tick}°C</text>`;
    });

    // 2. X Axis Ticks (Cycles)
    data.forEach((pt, i) => {
      const x = getX(i);
      html += `<text x="${x}" y="${H - 10}" fill="#64748b" font-size="9" text-anchor="middle" font-family="monospace">${pt.cycle}</text>`;
    });

    // X Axis Label
    html += `<text x="${padL + chartW / 2}" y="${H - 1}" fill="#94a3b8" font-size="9" text-anchor="middle" font-weight="600">Simulation Cycle</text>`;

    // 3. Build polyline point strings
    const fzPts = data.map((pt, i) => `${getX(i)},${getY(pt.freezer)}`).join(" ");
    const chPts = data.map((pt, i) => `${getX(i)},${getY(pt.chiller)}`).join(" ");
    const amPts = data.map((pt, i) => `${getX(i)},${getY(pt.ambient)}`).join(" ");

    // Ambient Line (Red)
    html += `<polyline points="${amPts}" fill="none" stroke="#f43f5e" stroke-width="2.2" stroke-linejoin="round"/>`;
    data.forEach((pt, i) => {
      html += `<circle cx="${getX(i)}" cy="${getY(pt.ambient)}" r="3" fill="#f43f5e"/>`;
    });

    // Chiller Line (Green)
    html += `<polyline points="${chPts}" fill="none" stroke="#10b981" stroke-width="2.2" stroke-linejoin="round"/>`;
    data.forEach((pt, i) => {
      html += `<circle cx="${getX(i)}" cy="${getY(pt.chiller)}" r="3" fill="#10b981"/>`;
    });

    // Freezer Line (Blue)
    html += `<polyline points="${fzPts}" fill="none" stroke="#0284c7" stroke-width="2.2" stroke-linejoin="round"/>`;
    data.forEach((pt, i) => {
      html += `<circle cx="${getX(i)}" cy="${getY(pt.freezer)}" r="3" fill="#0284c7"/>`;
    });

    svg.innerHTML = html;
  }

  updateCoaControlRegisters(fz, ch, am) {
    // 1. Monospace Terminal Strip below chart
    const termFz = document.getElementById("term-line-freezer");
    const termCh = document.getElementById("term-line-chiller");
    const termAm = document.getElementById("term-line-ambient");

    const rFz = fz?.registers || {};
    const rCh = ch?.registers || {};
    const rAm = am?.registers || {};

    if (termFz) {
      termFz.textContent = `FREEZER  | R0: ${(rFz.R0_target ?? -20.0).toFixed(2).padStart(6, " ")} | R1: ${(fz?.currentTemperature ?? -19.65).toFixed(2).padStart(6, " ")} | R2: ${(rFz.R2_error ?? 0.35).toFixed(2)} | R3: ${rFz.R3_control ?? 0} | R4: ${(rFz.R4_energy ?? 0.15).toFixed(2)} kWh | Compressor: ${fz?.compressorOn ? "ON" : "OFF"}`;
    }
    if (termCh) {
      termCh.textContent = `CHILLER  | R0: ${(rCh.R0_target ?? 4.0).toFixed(2).padStart(6, " ")} | R1: ${(ch?.currentTemperature ?? 4.35).toFixed(2).padStart(6, " ")} | R2: ${(rCh.R2_error ?? 0.35).toFixed(2)} | R3: ${rCh.R3_control ?? 0} | R4: ${(rCh.R4_energy ?? 0.10).toFixed(2)} kWh | Compressor: ${ch?.compressorOn ? "ON" : "OFF"}`;
    }
    if (termAm) {
      termAm.textContent = `AMBIENT  | R0: ${(rAm.R0_target ?? 25.0).toFixed(2).padStart(6, " ")} | R1: ${(am?.currentTemperature ?? 25.35).toFixed(2).padStart(6, " ")} | R2: ${(rAm.R2_error ?? 0.35).toFixed(2)} | R3: ${rAm.R3_control ?? 0} | R4: ${(rAm.R4_energy ?? 0.15).toFixed(2)} kWh | Compressor: ${am?.compressorOn ? "ON" : "OFF"}`;
    }

    // 2. COA Control Registers Table
    const setTbl = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setTbl("tbl-r0-freezer", (rFz.R0_target ?? -20.0).toFixed(2));
    setTbl("tbl-r0-chiller", (rCh.R0_target ?? 4.0).toFixed(2));
    setTbl("tbl-r0-ambient", (rAm.R0_target ?? 25.0).toFixed(2));

    setTbl("tbl-r1-freezer", (fz?.currentTemperature ?? -19.65).toFixed(2));
    setTbl("tbl-r1-chiller", (ch?.currentTemperature ?? 4.35).toFixed(2));
    setTbl("tbl-r1-ambient", (am?.currentTemperature ?? 25.35).toFixed(2));

    setTbl("tbl-r2-freezer", (rFz.R2_error ?? 0.35).toFixed(2));
    setTbl("tbl-r2-chiller", (rCh.R2_error ?? 0.35).toFixed(2));
    setTbl("tbl-r2-ambient", (rAm.R2_error ?? 0.35).toFixed(2));

    setTbl("tbl-r3-freezer", fz?.compressorOn ? "1 (ON)" : "0 (OFF)");
    setTbl("tbl-r3-chiller", ch?.compressorOn ? "1 (ON)" : "0 (OFF)");
    setTbl("tbl-r3-ambient", am?.compressorOn ? "1 (ON)" : "0 (OFF)");

    setTbl("tbl-r4-freezer", `${(rFz.R4_energy ?? 0.15).toFixed(2)} kWh`);
    setTbl("tbl-r4-chiller", `${(rCh.R4_energy ?? 0.10).toFixed(2)} kWh`);
    setTbl("tbl-r4-ambient", `${(rAm.R4_energy ?? 0.15).toFixed(2)} kWh`);
  }

  async simulateBreach(zoneName) {
    try {
      this.warehouse.triggerThermalBreach(zoneName);
      await fetch("/api/simulation/breach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ zoneName: zoneName })
      });
      this.fetchZones();
    } catch (err) {
      console.warn("Breach simulation error:", err);
    }
  }

  renderInventoryList() {
    this.renderInventoryModalTable();
    // Update bottom right Inventory Management card
    const totalBatchesEl = document.getElementById("inv-total-batches");
    if (totalBatchesEl) totalBatchesEl.textContent = this.inventoryData.length;

    const summaryBatch = document.getElementById("inv-summary-batch");
    const summaryProd = document.getElementById("inv-summary-prod");
    const summaryQty = document.getElementById("inv-summary-qty");
    const summaryExp = document.getElementById("inv-summary-exp");
    const summaryZone = document.getElementById("inv-summary-zone");

    if (this.nextFefoBatch) {
      if (summaryBatch) summaryBatch.textContent = this.nextFefoBatch.batchId;
      if (summaryProd) summaryProd.textContent = this.nextFefoBatch.productName;
      if (summaryQty) summaryQty.textContent = this.nextFefoBatch.quantity;
      if (summaryExp) summaryExp.textContent = this.nextFefoBatch.expiryDate;
      if (summaryZone) summaryZone.textContent = this.nextFefoBatch.zoneName;
    } else if (this.inventoryData.length > 0) {
      const b0 = this.inventoryData[0];
      if (summaryBatch) summaryBatch.textContent = b0.batchId;
      if (summaryProd) summaryProd.textContent = b0.productName;
      if (summaryQty) summaryQty.textContent = b0.quantity;
      if (summaryExp) summaryExp.textContent = b0.expiryDate;
      if (summaryZone) summaryZone.textContent = b0.zoneName;
    }
  }

  async dispatchFefoBatch() {
    if (!this.nextFefoBatch && (!this.inventoryData || this.inventoryData.length === 0)) {
      this.showToast("No eligible batches in warehouse inventory to dispatch.", "warn");
      return;
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const res = await fetch("/api/inventory/dispatch", {
        method: "POST",
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      const data = await res.json().catch(() => null);
      if (res.ok && data && data.success && data.batchId) {
        this.dispatchStackDepth = data.stackDepth ?? ((this.dispatchStackDepth || 0) + 1);
        const badge = document.getElementById("stack-depth-badge");
        if (badge) badge.textContent = this.dispatchStackDepth;
        const dsaDepth = document.getElementById("dsa-stack-depth");
        if (dsaDepth) dsaDepth.textContent = this.dispatchStackDepth;

        this.showToast(`Dispatched FEFO Batch ${data.batchId}`, "success");
        this.warehouse.animateDispatchWithAGV(data.batchId, () => {
          this.fetchInventory();
          this.fetchDsaState();
        });
      } else {
        this.showToast((data && data.message) || "No eligible batch available for dispatch.", "warn");
      }
    } catch (err) {
      if (err.name === "AbortError") {
        this.showToast("Dispatch request timed out connecting to server.", "error");
      } else {
        this.showToast("Connection notice: ColdFlow backend is initializing or unreachable on port 8080.", "error");
      }
    }
  }

  async undoLastDispatch() {
    // Fast client-side check if history is empty
    const currentDepth = this.dispatchStackDepth !== undefined ? this.dispatchStackDepth :
      parseInt(document.getElementById("stack-depth-badge")?.textContent || "0", 10);
    if (currentDepth <= 0) {
      this.showToast("Undo unavailable: Dispatch history is empty. Please dispatch a batch first using 'Dispatch FEFO'.", "warn");
      return;
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const res = await fetch("/api/dsa/undo-dispatch", {
        method: "POST",
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      const data = await res.json().catch(() => null);
      if (res.ok && data && data.success) {
        this.dispatchStackDepth = data.stackDepth ?? Math.max(0, currentDepth - 1);
        const badge = document.getElementById("stack-depth-badge");
        if (badge) badge.textContent = this.dispatchStackDepth;
        const dsaDepth = document.getElementById("dsa-stack-depth");
        if (dsaDepth) dsaDepth.textContent = this.dispatchStackDepth;

        await this.fetchInventory();
        await this.fetchDsaState();
        if (data.restoredBatch) {
          this.warehouse.highlightBatch(data.restoredBatch.batchId);
          this.showToast(`Restored Batch ${data.restoredBatch.batchId} to inventory`, "success");
        }
      } else {
        this.showToast((data && data.message) || "Undo failed: Dispatch history is empty.", "warn");
      }
    } catch (err) {
      if (err.name === "AbortError") {
        this.showToast("Undo request timed out connecting to ColdFlow server.", "error");
      } else {
        this.showToast("Connection notice: ColdFlow backend is initializing or unreachable on port 8080.", "error");
      }
    }
  }

  async submitAddBatch(e) {
    if (e && e.preventDefault) e.preventDefault();
    const batchId = document.getElementById("input-batch-id")?.value?.trim() || "";
    const productName = document.getElementById("input-product-name")?.value?.trim() || "";
    const quantity = parseInt(document.getElementById("input-quantity")?.value || "0", 10);
    let expiryDate = document.getElementById("input-expiry-date")?.value?.trim() || "";
    let rawZone = document.getElementById("select-zone-name")?.value || "Chiller";
    let zoneName = "Chiller";
    if (rawZone.includes("Freezer")) zoneName = "Freezer";
    else if (rawZone.includes("Ambient")) zoneName = "Ambient";
    else if (rawZone.includes("Chiller")) zoneName = "Chiller";

    if (!batchId || !productName) {
      this.showToast("Please provide both Batch ID and Product Name.", "warn");
      return;
    }
    if (isNaN(quantity) || quantity <= 0) {
      this.showToast("Please provide a valid quantity greater than 0.", "warn");
      return;
    }
    if (!expiryDate) {
      this.showToast("Please provide an expiry date (YYYY-MM-DD or DD/MM/YYYY).", "warn");
      return;
    }

    // Client-side date normalization: convert DD/MM/YYYY, MM/DD/YYYY, DD-MM-YYYY to YYYY-MM-DD
    let cleanExp = expiryDate.replace(/[\.\s]/g, "/").replace(/-/g, "/");
    if (cleanExp.includes("/")) {
      const parts = cleanExp.split("/").map((p) => p.trim());
      if (parts.length === 3) {
        if (parts[0].length === 4) { // YYYY/MM/DD
          expiryDate = `${parts[0]}-${parts[1].padStart(2, "0")}-${parts[2].padStart(2, "0")}`;
        } else if (parts[2].length === 4) { // DD/MM/YYYY
          expiryDate = `${parts[2]}-${parts[1].padStart(2, "0")}-${parts[0].padStart(2, "0")}`;
        }
      }
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);

      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId, productName, quantity, expiryDate, zoneName }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      const data = await res.json().catch(() => null);
      if (res.ok && data && data.success) {
        const modal = document.getElementById("modal-add-batch");
        if (modal) modal.style.display = "none";
        document.getElementById("form-add-batch")?.reset();
        await this.fetchInventory();
        this.warehouse.highlightBatch(batchId);
        this.showToast(`Batch ${batchId} added to ${zoneName}`, "success");
      } else {
        const msg = (data && data.message) ? data.message : `Failed to add batch (${res.status}: ${res.statusText})`;
        this.showToast(msg, "error");
      }
    } catch (err) {
      if (err.name === "AbortError") {
        this.showToast("Request timed out connecting to the server. Please verify ColdFlow is running on port 8080.", "error");
      } else {
        this.showToast("Error adding batch: " + (err.message || err), "error");
      }
    }
  }

  openAddBatchModal() {
    const modal = document.getElementById("modal-add-batch");
    if (modal) {
      modal.style.display = "flex";
      this.updateInboundCapacityBanner();
    }
  }

  updateInboundCapacityBanner() {
    const rawZone = document.getElementById("select-zone-name")?.value || "Chiller";
    let zoneName = "Chiller";
    if (rawZone.includes("Freezer")) zoneName = "Freezer";
    else if (rawZone.includes("Ambient")) zoneName = "Ambient";

    const capEl = document.getElementById("inbound-zone-capacity-info");
    const slotEl = document.getElementById("inbound-next-slot-info");
    const zData = (this.zonesData || []).find((z) => z.zoneName === zoneName);
    if (capEl) {
      if (zData && zData.maxCapacity !== undefined) {
        const rem = zData.remainingUnits ?? Math.max(0, zData.maxCapacity - (zData.usedUnits || 0));
        capEl.textContent = `${rem} / ${zData.maxCapacity} units free (${zData.occupancyPercent || 0}% full)`;
        capEl.style.color = rem <= 50 ? "var(--rose)" : "var(--emerald)";
      } else {
        capEl.textContent = "1000 units max";
      }
    }
    if (slotEl && this.warehouse && typeof this.warehouse.getNextOpenSlotLabel === "function") {
      slotEl.textContent = this.warehouse.getNextOpenSlotLabel(zoneName, this.inventoryData);
    }
  }

  openInventoryModal() {
    const modal = document.getElementById("modal-inventory-list");
    if (modal) {
      modal.style.display = "flex";
      this.renderInventoryModalTable();
    }
  }

  renderInventoryModalTable() {
    const tbody = document.getElementById("inventory-modal-tbody");
    const summaryEl = document.getElementById("inventory-modal-summary");
    if (!tbody) return;

    const search = (document.getElementById("inventory-modal-search")?.value || "").trim().toLowerCase();
    const zoneFilter = document.getElementById("inventory-modal-zone")?.value || "ALL";

    const sorted = [...(this.inventoryData || [])].sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate));
    const filtered = sorted.filter((b) => {
      const zoneOk = zoneFilter === "ALL" || (b.zoneName || "").toLowerCase() === zoneFilter.toLowerCase();
      const textOk = !search ||
        (b.batchId || "").toLowerCase().includes(search) ||
        (b.productName || "").toLowerCase().includes(search);
      return zoneOk && textOk;
    });

    const totalUnits = filtered.reduce((acc, b) => acc + (b.quantity || 0), 0);
    if (summaryEl) {
      summaryEl.textContent = `${filtered.length} batches · ${totalUnits} units`;
    }

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="padding:20px; text-align:center; color:var(--muted);">No matching inventory batches found.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map((b, idx) => {
      const isNextFefo = this.nextFefoBatch && b.batchId === this.nextFefoBatch.batchId;
      const z = (b.zoneName || "").toLowerCase();
      const zoneColor = z === "freezer" ? "#38bdf8" : (z === "chiller" ? "#10b981" : "#f43f5e");
      return `
        <tr style="border-bottom:1px solid rgba(255,255,255,0.06);">
          <td style="padding:9px 12px; color:var(--muted);">${idx + 1}</td>
          <td style="padding:9px 12px; font-weight:700; color:#fff;">
            ${b.batchId}
            ${isNextFefo ? '<span style="margin-left:6px; font-size:10px; padding:1px 6px; border-radius:4px; background:rgba(245,158,11,0.2); color:var(--amber);">FEFO</span>' : ""}
          </td>
          <td style="padding:9px 12px;">${b.productName}</td>
          <td style="padding:9px 12px;"><span style="color:${zoneColor}; font-weight:600;">${b.zoneName}</span></td>
          <td style="padding:9px 12px; font-weight:600;">${b.quantity}</td>
          <td style="padding:9px 12px; font-family:monospace; color:var(--muted);">${b.expiryDate}</td>
          <td style="padding:9px 12px; text-align:right; white-space:nowrap;">
            <button class="btn btn-secondary" style="padding:3px 8px; font-size:11px;" onclick="document.getElementById('modal-inventory-list').style.display='none'; window.controller.switchTab('studio'); window.controller.inspectBatchById('${b.batchId}')">Locate</button>
            <button class="btn btn-amber" style="padding:3px 8px; font-size:11px;" onclick="window.controller.dispatchSpecificBatch('${b.batchId}')">Dispatch</button>
            <button class="btn btn-secondary" style="padding:3px 8px; font-size:11px;" onclick="window.controller.editBatchQuantity('${b.batchId}')">Edit</button>
            <button class="btn btn-secondary" style="padding:3px 8px; font-size:11px; color:var(--rose); border-color:rgba(244,63,94,0.4);" onclick="window.controller.deleteSpecificBatch('${b.batchId}')">Del</button>
          </td>
        </tr>
      `;
    }).join("");
  }

  async triggerSimulationCycle() {
    try {
      this.simCycleCounter++;
      const res = await fetch("/api/simulation/cycle", { method: "POST" });
      this.zonesData = await res.json();
      const fz = this.zonesData.find((z) => z.zoneName === "Freezer");
      const ch = this.zonesData.find((z) => z.zoneName === "Chiller");
      const am = this.zonesData.find((z) => z.zoneName === "Ambient");
      if (fz && ch && am) {
        this.tempHistory.push({
          cycle: this.simCycleCounter,
          freezer: fz.currentTemperature,
          chiller: ch.currentTemperature,
          ambient: am.currentTemperature
        });
        if (this.tempHistory.length > 18) {
          this.tempHistory.shift();
        }
      }
      this.renderZoneCards();
      this.warehouse.updateZoneTemperatures(this.zonesData);
      this.fetchCoaState();
      this.fetchJavaLogs();
    } catch (err) {
      console.warn("Simulation cycle error:", err);
    }
  }

  inspectBatchById(batchId) {
    const batch = this.inventoryData.find((b) => b.batchId === batchId);
    if (!batch) return;
    this.selectedBatch = batch;
    const drawer = document.getElementById("batch-inspector-drawer");
    if (drawer) {
      drawer.style.display = "block";
      document.getElementById("inspect-batch-id").textContent = batch.batchId;
      document.getElementById("inspect-product-name").textContent = batch.productName;
      document.getElementById("inspect-quantity").textContent = `${batch.quantity} units`;
      document.getElementById("inspect-zone").textContent = batch.zoneName;
      document.getElementById("inspect-expiry").textContent = batch.expiryDate;
      const isFefo = this.nextFefoBatch && batch.batchId === this.nextFefoBatch.batchId;
      const fefoTag = document.getElementById("inspect-fefo-tag");
      if (fefoTag) fefoTag.style.display = isFefo ? "inline-block" : "none";
    }
    this.warehouse.highlightBatch(batchId);
  }

  async dispatchSpecificBatch(batchId) {
    if (!batchId) return;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      const res = await fetch("/api/inventory/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.success) {
        this.dispatchStackDepth = data.stackDepth ?? ((this.dispatchStackDepth || 0) + 1);
        const badge = document.getElementById("stack-depth-badge");
        if (badge) badge.textContent = this.dispatchStackDepth;
        const dsaDepth = document.getElementById("dsa-stack-depth");
        if (dsaDepth) dsaDepth.textContent = this.dispatchStackDepth;

        const drawer = document.getElementById("batch-inspector-drawer");
        if (drawer) drawer.style.display = "none";

        this.showToast(`Dispatched Batch ${batchId}`, "success");
        this.warehouse.animateDispatchWithAGV(batchId, () => {
          this.fetchInventory();
          this.fetchDsaState();
        });
      } else {
        this.showToast((data && data.message) || ("Failed to dispatch batch " + batchId), "error");
      }
    } catch (err) {
      if (err.name === "AbortError") {
        this.showToast("Dispatch request timed out connecting to server.", "error");
      } else {
        this.showToast("Error dispatching batch: " + (err.message || err), "error");
      }
    }
  }

  async editBatchQuantity(batchId) {
    if (!batchId) return;
    const batch = this.inventoryData.find((b) => b.batchId === batchId);
    const currentQty = batch ? batch.quantity : 100;
    const input = prompt(`Update Quantity for Batch ${batchId} (${batch ? batch.productName : ""}):`, currentQty);
    if (input === null) return;
    const newQty = parseInt(input.trim(), 10);
    if (isNaN(newQty) || newQty < 0) {
      this.showToast("Invalid quantity. Must be a non-negative integer.", "warn");
      return;
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      const res = await fetch("/api/inventory/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId, quantity: newQty }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.success) {
        await this.fetchInventory();
        this.inspectBatchById(batchId);
        this.showToast(`Updated Batch ${batchId} quantity to ${newQty}`, "success");
      } else {
        this.showToast((data && data.message) || ("Failed to update quantity for batch " + batchId), "error");
      }
    } catch (err) {
      if (err.name === "AbortError") {
        this.showToast("Update request timed out connecting to server.", "error");
      } else {
        this.showToast("Error updating quantity: " + (err.message || err), "error");
      }
    }
  }

  async deleteSpecificBatch(batchId) {
    if (!batchId) return;
    if (!confirm(`Are you sure you want to permanently delete Batch ${batchId} from the warehouse?`)) return;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      const res = await fetch("/api/inventory/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.success) {
        const drawer = document.getElementById("batch-inspector-drawer");
        if (drawer) drawer.style.display = "none";
        await this.fetchInventory();
        await this.fetchDsaState();
        this.showToast(`Deleted Batch ${batchId}`, "success");
      } else {
        this.showToast((data && data.message) || ("Failed to delete batch " + batchId), "error");
      }
    } catch (err) {
      if (err.name === "AbortError") {
        this.showToast("Delete request timed out connecting to server.", "error");
      } else {
        this.showToast("Error deleting batch: " + (err.message || err), "error");
      }
    }
  }

  openZoneInspector(zoneName) {
    const zone = this.zonesData.find((z) => z.zoneName === zoneName);
    if (!zone) return;
    this.selectedZone = zone;
    const drawer = document.getElementById("zone-inspector-drawer");
    if (drawer) {
      drawer.style.display = "block";
      this.renderZoneInspector(zone);
    }
    this.focusZone(zoneName);
  }

  renderZoneInspector(zone) {
    document.getElementById("zone-inspect-title").textContent = `${zone.zoneName} Diagnostics`;
    document.getElementById("zone-inspect-temp").textContent = `${zone.currentTemperature.toFixed(2)} °C`;
    document.getElementById("zone-inspect-target").textContent = `${zone.targetTemperature.toFixed(1)} °C`;
    document.getElementById("zone-inspect-compressor").textContent = zone.compressorOn ? "ACTIVE" : "STANDBY";

    if (zone.registers) {
      document.getElementById("reg-r0").textContent = zone.registers.R0_target.toFixed(1);
      document.getElementById("reg-r1").textContent = zone.registers.R1_current.toFixed(2);
      document.getElementById("reg-r2").textContent = zone.registers.R2_error.toFixed(2);
      document.getElementById("reg-r3").textContent = `0x${zone.registers.R3_control.toString(16).toUpperCase()}`;
      document.getElementById("reg-r4").textContent = zone.registers.R4_energy.toFixed(3);
    }

    const costEl = document.getElementById("zone-inspect-cost");
    const dutyEl = document.getElementById("zone-inspect-duty");
    const savEl = document.getElementById("zone-inspect-savings");
    if (costEl) costEl.textContent = `₹${(zone.energyCostInr ?? 0).toFixed(2)}`;
    if (dutyEl) dutyEl.textContent = `${(zone.compressorDutyCyclePercent ?? 0).toFixed(1)}%`;
    if (savEl) savEl.textContent = `₹${(zone.hysteresisSavingsInr ?? 0).toFixed(2)} (${(zone.hysteresisSavingsKwh ?? 0).toFixed(2)} kWh)`;
  }

  handle3DSelection(userData) {
    if (userData.type === "batchPallet") {
      this.inspectBatchById(userData.batchId);
    } else if (userData.type === "sensor") {
      this.selectedSensorId = userData.sensorId;
      this.switchTab("analytics");
    } else if (userData.type === "indicatorBulb") {
      this.openZoneInspector(userData.zone);
    }
  }

  switchCameraPreset(preset) {
    if (preset === "overview") this.warehouse.focusCameraOn(0, 4, -2, 0, 26, 52);
    else if (preset === "freezer") this.warehouse.focusCameraOn(-30, 4, 0, -30, 16, 32);
    else if (preset === "chiller") this.warehouse.focusCameraOn(0, 4, 0, 0, 16, 32);
    else if (preset === "ambient") this.warehouse.focusCameraOn(30, 4, 0, 30, 16, 32);
    else if (preset === "dock") this.warehouse.focusCameraOn(0, 2, 18, 0, 10, 36);
  }

  focusZone(zoneName) {
    if (zoneName === "Freezer") this.switchCameraPreset("freezer");
    else if (zoneName === "Chiller") this.switchCameraPreset("chiller");
    else if (zoneName === "Ambient") this.switchCameraPreset("ambient");
  }

  // =========================================================================
  // DSA OPERATIONS STUDIO (CO1 - CO5)
  // =========================================================================
  async fetchDsaState() {
    try {
      const res = await fetch("/api/dsa/state");
      const dsa = await res.json();

      // CO1: Circular Buffer
      const cb = dsa.co1_circular_buffer;
      if (cb) {
        document.getElementById("dsa-moving-avg").textContent = `${cb.movingAverage.toFixed(2)} °C`;
        const grid = document.getElementById("dsa-circular-buffer-grid");
        if (grid) {
          grid.innerHTML = "";
          for (let i = 0; i < 10; i++) {
            const r = cb.readings && cb.readings[i];
            const cell = document.createElement("div");
            cell.style.cssText = "background:rgba(0,0,0,0.3); border:1px solid var(--line); border-radius:6px; padding:6px; text-align:center; font-family:monospace; font-size:11px;";
            if (r) {
              cell.innerHTML = `<div style="font-size:10px; color:var(--muted);">[Slot ${i}]</div><strong style="color:var(--cyan);">${r.temperature.toFixed(1)}°C</strong><div style="font-size:9px; color:var(--muted);">${r.humidity.toFixed(0)}%</div>`;
            } else {
              cell.innerHTML = `<div style="font-size:10px; color:var(--muted);">[Slot ${i}]</div><span style="color:var(--muted);">EMPTY</span>`;
            }
            grid.appendChild(cell);
          }
        }
      }

      // CO2: Linked Lists
      this.dsaCo2Data = dsa.co2_linked_lists;
      this.renderDll();
      this.renderSll();
      this.renderCll();

      // CO3: Dispatch Stack & Alert Queue
      const sq = dsa.co3_stack_queues;
      if (sq) {
        document.getElementById("dsa-stack-depth").textContent = sq.dispatchStackDepth || 0;
        const stackList = document.getElementById("dsa-stack-items");
        if (stackList) {
          stackList.innerHTML = "";
          if (sq.dispatchStackHistory && sq.dispatchStackHistory.length > 0) {
            sq.dispatchStackHistory.forEach((rec, idx) => {
              const b = rec.batch;
              const row = document.createElement("div");
              row.style.cssText = "padding:3px 0; border-bottom:1px solid rgba(255,255,255,0.05);";
              row.textContent = `[${idx + 1}] ${b.batchId} (${b.productName}) - ${b.quantity}u`;
              stackList.appendChild(row);
            });
          } else {
            stackList.textContent = "Dispatch stack is empty (No history).";
          }
        }

        const alertList = document.getElementById("dsa-alert-items");
        if (alertList) {
          alertList.innerHTML = "";
          if (sq.alertQueue && sq.alertQueue.length > 0) {
            sq.alertQueue.forEach((msg) => {
              const div = document.createElement("div");
              div.style.cssText = "padding:3px 0; color:var(--amber); border-bottom:1px solid rgba(255,255,255,0.05);";
              div.textContent = `⚠ ${msg}`;
              alertList.appendChild(div);
            });
          } else {
            alertList.textContent = "All stock and temperatures normal.";
          }
        }
      }

      // CO5: Hash Table
      const ht = dsa.co5_hash_table;
      if (ht) {
        document.getElementById("hash-load-factor").textContent = ht.loadFactor.toFixed(3);
        const bucketsEl = document.getElementById("hash-buckets-container");
        if (bucketsEl && ht.bucketLayout) {
          bucketsEl.innerHTML = "";
          ht.bucketLayout.forEach((b) => {
            const cell = document.createElement("div");
            cell.className = `bucket-cell ${b.itemCount > 1 ? "has-collision" : ""}`;
            let text = `B[${b.bucketIndex}]: `;
            if (b.itemCount === 0) {
              text += `<span style="color:var(--muted);">null</span>`;
            } else {
              text += b.entries.map((e) => `<strong style="color:var(--cyan);">${e.batchId}</strong>`).join(" -> ");
            }
            cell.innerHTML = text;
            bucketsEl.appendChild(cell);
          });
        }
      }
    } catch (err) {
      console.warn("DSA state error:", err);
    }
  }

  renderSll() {
    const el = document.getElementById("dsa-sll-display");
    if (!el || !this.dsaCo2Data?.singlyLinkedList_BatchLedger) return;
    const items = this.dsaCo2Data.singlyLinkedList_BatchLedger;
    let html = "HEAD -> ";
    items.forEach((item) => {
      html += `[${item.batchId}: ${item.productName}] -> `;
    });
    html += "NULL";
    el.innerHTML = html;
  }

  renderDll() {
    const el = document.getElementById("dsa-dll-display");
    if (!el || !this.dsaCo2Data?.doublyLinkedList_InventoryFlow) return;
    let items = [...this.dsaCo2Data.doublyLinkedList_InventoryFlow];
    if (this.dllDirection === "backward") items.reverse();

    let html = this.dllDirection === "forward" ? "HEAD ⇄ " : "TAIL ⇄ ";
    items.forEach((item) => {
      html += `[${item.batchId}] ⇄ `;
    });
    html += "NULL";
    el.innerHTML = html;
  }

  renderCll() {
    const el = document.getElementById("dsa-cll-display");
    if (!el || !this.dsaCo2Data?.circularLinkedList_ZoneMonitor) return;
    const items = this.dsaCo2Data.circularLinkedList_ZoneMonitor;
    let html = "LOOP: ";
    items.forEach((item) => {
      html += `[${item.zone}: ${item.temp.toFixed(1)}°C] ↻ `;
    });
    html += "(Freezer)";
    el.innerHTML = html;
  }

  async runSearchCompare() {
    const query = document.getElementById("input-dsa-search-query")?.value.trim() || "CF001";
    try {
      const resLin = await fetch(`/api/dsa/search?query=${encodeURIComponent(query)}&type=linear`);
      const dataLin = await resLin.json().catch(() => null);
      if (dataLin) {
        document.getElementById("linear-search-steps").textContent = dataLin.steps ?? "--";
        document.getElementById("linear-search-time").textContent = (dataLin.elapsedNanoseconds ?? 0).toLocaleString();
      }

      const resBin = await fetch(`/api/dsa/search?query=${encodeURIComponent(query)}&type=binary`);
      const dataBin = await resBin.json().catch(() => null);
      if (dataBin) {
        document.getElementById("binary-search-steps").textContent = dataBin.steps ?? "--";
        document.getElementById("binary-search-time").textContent = (dataBin.elapsedNanoseconds ?? 0).toLocaleString();
      }

      const matchEl = document.getElementById("dsa-search-match-result");
      if (matchEl) {
        const rec = (dataBin && dataBin.record) || (dataLin && dataLin.record);
        if (rec) {
          matchEl.innerHTML = `<span style="color:var(--emerald);">Matched:</span> <strong>${rec.batchId}</strong> · ${rec.productName} (${rec.quantity} units, ${rec.zoneName}, Exp: ${rec.expiryDate})`;
        } else {
          matchEl.innerHTML = `<span style="color:var(--rose);">No batch or product found matching '${query}'.</span>`;
        }
      }
    } catch (err) {
      console.warn("Search error:", err);
    }
  }

  async runSort(key) {
    try {
      const res = await fetch(`/api/dsa/sort?key=${encodeURIComponent(key)}`);
      const data = await res.json().catch(() => null);
      if (data && data.sortedCount !== undefined) {
        const resultEl = document.getElementById("hash-lookup-result");
        if (resultEl) {
          resultEl.innerHTML = `<span style="color:var(--emerald);">✓ Sorted ${data.sortedCount} records by <strong>${key}</strong> in ${(data.elapsedNanoseconds || 0).toLocaleString()} ns</span>`;
        }
      }
      await this.fetchInventory();
    } catch (err) {
      console.warn("Sort error:", err);
    }
  }

  async runHashLookup() {
    const key = document.getElementById("input-hash-key")?.value.trim() || "CF001";
    try {
      const res = await fetch(`/api/dsa/hash-lookup?key=${encodeURIComponent(key)}`);
      const data = await res.json().catch(() => null);
      const resultEl = document.getElementById("hash-lookup-result");
      if (resultEl) {
        if (data && data.found && data.entry) {
          const via = data.matchedBy === "productName" ? " via product name" : "";
          resultEl.innerHTML = `<span style="color:var(--emerald);">Found in Bucket [${data.computedBucket}]${via}:</span> <strong>${data.entry.batchId}</strong> (${data.entry.productName}, ${data.entry.quantity} units, Zone: ${data.entry.zoneName})`;
        } else if (data) {
          resultEl.innerHTML = `<span style="color:var(--rose);">Key '${key}' hashed to Bucket [${data.computedBucket}] but not found.</span>`;
        } else {
          resultEl.innerHTML = `<span style="color:var(--rose);">Hash lookup failed connecting to server.</span>`;
        }
      }
    } catch (err) {
      console.warn("Hash lookup error:", err);
    }
  }

  // =========================================================================
  // DSA STEP-BY-STEP ALGORITHM ANIMATOR (Binary Search, Heap, Hash Chaining)
  // =========================================================================
  initDsaAnimator() {
    this.animState = {
      algo: "binarySearch",
      playing: false,
      timer: null,
      step: 0,
      data: [10, 22, 35, 42, 58, 64, 71, 85, 93, 108],
      target: 42,
      low: 0,
      high: 9,
      mid: 4,
      found: false,
      heapData: [12, 25, 30, 48, 52, 65, 80],
      heapIdx: -1,
      heapStep: 0,
      hashBucket: 0,
      hashStep: 0
    };
    this.renderAnimatorStage();
  }

  stepAlgorithmAnimation() {
    const algo = document.getElementById("anim-algo-select")?.value || "binarySearch";
    this.animState.algo = algo;
    if (algo === "binarySearch") this.stepBinarySearch();
    else if (algo === "heapSift") this.stepHeapSift();
    else if (algo === "hashChain") this.stepHashChain();
  }

  stepBinarySearch() {
    const s = this.animState;
    const statusEl = document.getElementById("animator-status-text");

    if (s.found) {
      if (statusEl) statusEl.textContent = `Search Complete: Target ${s.target} found at index ${s.mid} in ${s.step} steps! (O(log N))`;
      this.pauseAlgorithmAnimation();
      return;
    }
    if (s.low > s.high) {
      if (statusEl) statusEl.textContent = `Search Complete: Target ${s.target} not found (low > high).`;
      this.pauseAlgorithmAnimation();
      return;
    }

    s.step++;
    s.mid = Math.floor((s.low + s.high) / 2);
    const midVal = s.data[s.mid];

    if (midVal === s.target) {
      s.found = true;
      if (statusEl) statusEl.textContent = `Step ${s.step}: A[${s.mid}] = ${midVal} MATCHES target ${s.target}! Found in O(log N).`;
    } else if (midVal < s.target) {
      if (statusEl) statusEl.textContent = `Step ${s.step}: A[${s.mid}]=${midVal} < ${s.target}. Eliminating left half [${s.low}..${s.mid}]. Advancing low to ${s.mid + 1}.`;
      s.low = s.mid + 1;
    } else {
      if (statusEl) statusEl.textContent = `Step ${s.step}: A[${s.mid}]=${midVal} > ${s.target}. Eliminating right half [${s.mid}..${s.high}]. Decreasing high to ${s.mid - 1}.`;
      s.high = s.mid - 1;
    }
    this.renderAnimatorStage();
  }

  stepHeapSift() {
    const s = this.animState;
    const statusEl = document.getElementById("animator-status-text");

    if (s.heapStep === 0) {
      s.heapData.push(8);
      s.heapIdx = s.heapData.length - 1;
      s.heapStep = 1;
      if (statusEl) statusEl.textContent = `Step 1: Appended new batch priority key 8 at leaf index ${s.heapIdx}. Sift-Up required.`;
    } else if (s.heapStep >= 1) {
      const parentIdx = Math.floor((s.heapIdx - 1) / 2);
      if (s.heapIdx > 0 && s.heapData[s.heapIdx] < s.heapData[parentIdx]) {
        const childVal = s.heapData[s.heapIdx];
        const parentVal = s.heapData[parentIdx];
        s.heapData[parentIdx] = childVal;
        s.heapData[s.heapIdx] = parentVal;
        if (statusEl) statusEl.textContent = `Step ${s.heapStep + 1}: Swap child (${childVal}) < parent (${parentVal}). Moving up to parent index ${parentIdx}.`;
        s.heapIdx = parentIdx;
        s.heapStep++;
      } else {
        if (statusEl) statusEl.textContent = `FEFO Min-Heap property restored! Element is now at root index ${s.heapIdx}. O(log N) complete.`;
        this.pauseAlgorithmAnimation();
      }
    }
    this.renderAnimatorStage();
  }

  stepHashChain() {
    const s = this.animState;
    const statusEl = document.getElementById("animator-status-text");
    const targetKey = document.getElementById("anim-target-input")?.value?.trim() || "CF042";

    if (s.hashStep === 0) {
      let hash = 0;
      for (let i = 0; i < targetKey.length; i++) {
        hash = (hash * 31 + targetKey.charCodeAt(i)) & 0x7fffffff;
      }
      s.hashBucket = hash % 16;
      s.hashStep = 1;
      if (statusEl) statusEl.textContent = `Step 1: Polynomial hash for "${targetKey}" = ${hash}. Target bucket index = ${s.hashBucket} (hash % 16).`;
    } else if (s.hashStep === 1) {
      s.hashStep = 2;
      if (statusEl) statusEl.textContent = `Step 2: Directly addressing bucket [${s.hashBucket}] in O(1) time. Inspecting separate chain.`;
    } else {
      if (statusEl) statusEl.textContent = `Step 3: Found batch "${targetKey}" in bucket [${s.hashBucket}] linked list! Average time complexity O(1).`;
      this.pauseAlgorithmAnimation();
    }
    this.renderAnimatorStage();
  }

  renderAnimatorStage() {
    const stage = document.getElementById("animator-visual-stage");
    if (!stage) return;
    stage.innerHTML = "";
    const s = this.animState;

    if (s.algo === "binarySearch") {
      s.data.forEach((val, idx) => {
        const cell = document.createElement("div");
        cell.className = "anim-node";
        const isLow = (idx === s.low);
        const isMid = (idx === s.mid);
        const isHigh = (idx === s.high);
        const isEliminated = (idx < s.low || idx > s.high);
        const isMatch = s.found && (idx === s.mid);

        if (isMatch) cell.classList.add("match");
        else if (isMid) cell.classList.add("mid");
        else if (isLow) cell.classList.add("low");
        else if (isHigh) cell.classList.add("high");
        if (isEliminated && !isMatch) cell.classList.add("eliminated");

        let tag = "";
        if (isMid && isLow && isHigh) tag = "L/M/H";
        else if (isLow && isMid) tag = "L/M";
        else if (isMid && isHigh) tag = "M/H";
        else if (isLow) tag = "LOW";
        else if (isMid) tag = "MID";
        else if (isHigh) tag = "HIGH";

        if (tag) {
          const pTag = document.createElement("span");
          pTag.className = "pointer-tag";
          pTag.textContent = tag;
          cell.appendChild(pTag);
        }

        const vSpan = document.createElement("span");
        vSpan.textContent = val;
        cell.appendChild(vSpan);

        const iSpan = document.createElement("span");
        iSpan.style.fontSize = "9px";
        iSpan.style.color = "var(--muted)";
        iSpan.textContent = `[${idx}]`;
        cell.appendChild(iSpan);

        stage.appendChild(cell);
      });
    } else if (s.algo === "heapSift") {
      s.heapData.forEach((val, idx) => {
        const cell = document.createElement("div");
        cell.className = "anim-node";
        if (idx === s.heapIdx) cell.classList.add("mid");

        const vSpan = document.createElement("span");
        vSpan.textContent = val;
        cell.appendChild(vSpan);

        const iSpan = document.createElement("span");
        iSpan.style.fontSize = "9px";
        iSpan.style.color = "var(--muted)";
        iSpan.textContent = idx === 0 ? "Root" : `N${idx}`;
        cell.appendChild(iSpan);

        stage.appendChild(cell);
      });
    } else {
      for (let b = 0; b < 16; b++) {
        const cell = document.createElement("div");
        cell.className = "anim-node";
        if (s.hashStep >= 1 && b === s.hashBucket) cell.classList.add("match");
        const vSpan = document.createElement("span");
        vSpan.textContent = `B${b}`;
        cell.appendChild(vSpan);
        stage.appendChild(cell);
      }
    }
  }

  playAlgorithmAnimation() {
    if (this.animState.playing) return;
    this.animState.playing = true;
    this.animState.timer = setInterval(() => {
      this.stepAlgorithmAnimation();
    }, 750);
  }

  pauseAlgorithmAnimation() {
    this.animState.playing = false;
    if (this.animState.timer) {
      clearInterval(this.animState.timer);
      this.animState.timer = null;
    }
  }

  resetAlgorithmAnimation() {
    this.pauseAlgorithmAnimation();
    const algo = document.getElementById("anim-algo-select")?.value || "binarySearch";
    const targetVal = parseInt(document.getElementById("anim-target-input")?.value, 10) || 42;
    this.animState = {
      algo: algo,
      playing: false,
      timer: null,
      step: 0,
      data: [10, 22, 35, 42, 58, 64, 71, 85, 93, 108],
      target: targetVal,
      low: 0,
      high: 9,
      mid: 4,
      found: false,
      heapData: [12, 25, 30, 48, 52, 65, 80],
      heapIdx: -1,
      heapStep: 0,
      hashBucket: 0,
      hashStep: 0
    };
    const statusEl = document.getElementById("animator-status-text");
    if (statusEl) statusEl.textContent = `Reset. Ready to animate ${algo}.`;
    this.renderAnimatorStage();
  }

  // =========================================================================
  // EMPIRICAL BIG-O BENCHMARK ENGINE (/api/dsa/benchmark)
  // =========================================================================
  async runBigOBenchmark() {
    const btn = document.getElementById("btn-run-big-o");
    if (btn) btn.textContent = "Benchmarking...";
    try {
      const res = await fetch("/api/dsa/benchmark");
      const data = await res.json().catch(() => null);

      if (data && data.linearSearchNs && data.binarySearchNs && data.hashLookupNs) {
        const linBadge = document.getElementById("bench-lin-10k");
        const binBadge = document.getElementById("bench-bin-10k");
        const hashBadge = document.getElementById("bench-hash-10k");

        if (linBadge && data.linearSearchNs[2] !== undefined) linBadge.textContent = data.linearSearchNs[2].toFixed(1);
        if (binBadge && data.binarySearchNs[2] !== undefined) binBadge.textContent = data.binarySearchNs[2].toFixed(1);
        if (hashBadge && data.hashLookupNs[2] !== undefined) hashBadge.textContent = data.hashLookupNs[2].toFixed(1);

        this.renderBigOChart(data);
      }
    } catch (err) {
      console.warn("Benchmark error:", err);
    } finally {
      if (btn) btn.textContent = "⚡ Run 10K Benchmark";
    }
  }

  renderBigOChart(data) {
    const svg = document.getElementById("benchmark-chart-svg");
    if (!svg) return;

    const w = 500, h = 150, pad = 35;
    const maxVal = Math.max(...data.linearSearchNs, 100);

    const xCoords = [pad + 30, w / 2, w - pad - 20];
    const getY = (val) => h - pad - (val / maxVal) * (h - pad * 2);

    let linPoints = xCoords.map((x, i) => `${x},${getY(data.linearSearchNs[i])}`).join(" ");
    let binPoints = xCoords.map((x, i) => `${x},${getY(data.binarySearchNs[i])}`).join(" ");
    let hashPoints = xCoords.map((x, i) => `${x},${getY(data.hashLookupNs[i])}`).join(" ");

    svg.innerHTML = `
      <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#334155" stroke-width="1"/>
      <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="#334155" stroke-width="1"/>
      <text x="${xCoords[0]}" y="${h - 15}" fill="#64748b" font-size="10" text-anchor="middle">N=100</text>
      <text x="${xCoords[1]}" y="${h - 15}" fill="#64748b" font-size="10" text-anchor="middle">N=1,000</text>
      <text x="${xCoords[2]}" y="${h - 15}" fill="#64748b" font-size="10" text-anchor="middle">N=10,000</text>
      <text x="${pad + 4}" y="${pad + 8}" fill="#64748b" font-size="9">Nanoseconds (ns)</text>

      <polyline points="${linPoints}" fill="none" stroke="#f43f5e" stroke-width="2.5"/>
      <polyline points="${binPoints}" fill="none" stroke="#06b6d4" stroke-width="2.5"/>
      <polyline points="${hashPoints}" fill="none" stroke="#10b981" stroke-width="2.5"/>

      ${xCoords.map((x, i) => `<circle cx="${x}" cy="${getY(data.linearSearchNs[i])}" r="4" fill="#f43f5e"/>`).join("")}
      ${xCoords.map((x, i) => `<circle cx="${x}" cy="${getY(data.binarySearchNs[i])}" r="4" fill="#06b6d4"/>`).join("")}
      ${xCoords.map((x, i) => `<circle cx="${x}" cy="${getY(data.hashLookupNs[i])}" r="4" fill="#10b981"/>`).join("")}
    `;
  }

  // =========================================================================
  // COA HARDWARE & PIPELINE (CO1 - CO4)
  // =========================================================================
  async fetchCoaState() {
    try {
      const res = await fetch("/api/coa/state");
      const coa = await res.json();

      // CO1 & CO2: 64-Bit x86-64 Registers
      const regs = coa.coa_64bit_registers || coa.coa_80386_registers;
      if (regs) {
        document.getElementById("coa-reg-eax").textContent = regs.RAX_targetTemp ?? regs.EAX_targetTemp;
        document.getElementById("coa-reg-ebx").textContent = regs.RBX_currentTemp ?? regs.EBX_currentTemp;
        document.getElementById("coa-reg-ecx").textContent = regs.RCX_error ?? regs.ECX_error;
        document.getElementById("coa-reg-edx").textContent = regs.RDX_coolingStatus ?? regs.EDX_coolingStatus;
        document.getElementById("coa-reg-esi").textContent = regs.RSI_trend ?? regs.ESI_trend;
        const flags = regs.RFLAGS || regs.EFLAGS;
        if (flags) {
          document.getElementById("coa-flag-zf").textContent = flags.ZF;
          document.getElementById("coa-flag-sf").textContent = flags.SF;
          document.getElementById("coa-flag-cf").textContent = flags.CF;
          document.getElementById("coa-flag-of").textContent = flags.OF;
        }
      }

      // CO3: ALU & Shift-and-Add Multiplication
      const alu = coa.coa_arithmetic_unit;
      if (alu) {
        document.getElementById("alu-op-a").textContent = alu.operandA;
        document.getElementById("alu-op-a-bin").textContent = alu.operandA_binary;
        document.getElementById("alu-op-a-hex").textContent = alu.operandA_hex;
        document.getElementById("alu-op-b").textContent = alu.operandB;
        document.getElementById("alu-op-b-bin").textContent = alu.operandB_binary;
        document.getElementById("alu-op-b-hex").textContent = alu.operandB_hex;
        document.getElementById("alu-res-add").textContent = alu.ADD;
        document.getElementById("alu-res-sub").textContent = alu.SUB;
        document.getElementById("alu-res-mul").textContent = alu.MUL;
        document.getElementById("alu-res-div").textContent = alu.DIV;

        const stepsEl = document.getElementById("alu-shift-add-steps");
        if (stepsEl && alu.shiftAddMultiplicationSteps) {
          stepsEl.innerHTML = alu.shiftAddMultiplicationSteps.map((s) => `<div>${s}</div>`).join("");
        }
      }

      // CO4: 5-Stage Pipeline Simulation & Control Signals
      const pipe = coa.coa_pipeline_simulation;
      if (pipe) {
        const tbody = document.getElementById("pipeline-tbody");
        if (tbody && pipe.pipelineCycles) {
          tbody.innerHTML = "";
          pipe.pipelineCycles.forEach((c) => {
            const tr = document.createElement("tr");
            let hazardHtml = c.hazard;
            if (hazardHtml.includes("FWD")) hazardHtml = `<span class="forward-tag">${hazardHtml}</span>`;
            if (hazardHtml.includes("STALL") || hazardHtml.includes("Flush")) hazardHtml = `<span class="bubble-tag">${hazardHtml}</span>`;

            tr.innerHTML = `
              <td>${c.cycle}</td>
              <td>${c.IF}</td>
              <td>${c.ID}</td>
              <td>${c.EX}</td>
              <td>${c.MEM}</td>
              <td>${c.WB}</td>
              <td>${hazardHtml}</td>
            `;
            tbody.appendChild(tr);
          });
        }

        const hwDiv = document.getElementById("hardwired-signals-table");
        if (hwDiv && pipe.hardwiredControlSignals) {
          let html = '<table style="width:100%; border-collapse:collapse;">';
          html += '<tr><th>Op</th><th>RegWrite</th><th>ALUSrc</th><th>ALUOp</th><th>Branch</th></tr>';
          for (const [op, s] of Object.entries(pipe.hardwiredControlSignals)) {
            html += `<tr><td><strong>${op}</strong></td><td>${s.RegWrite}</td><td>${s.ALUSrc}</td><td>${s.ALUOp}</td><td>${s.Branch}</td></tr>`;
          }
          html += "</table>";
          hwDiv.innerHTML = html;
        }

        const msDiv = document.getElementById("microprogrammed-signals-table");
        if (msDiv && pipe.microprogrammedControlSignals) {
          let html = '<table style="width:100%; border-collapse:collapse;">';
          html += '<tr><th>Op</th><th>CAR</th><th>Micro-Word</th><th>Next</th></tr>';
          for (const [op, s] of Object.entries(pipe.microprogrammedControlSignals)) {
            html += `<tr><td><strong>${op}</strong></td><td>${s.CAR}</td><td>${s.microWord}</td><td>${s.nextAddr}</td></tr>`;
          }
          html += "</table>";
          msDiv.innerHTML = html;
        }
      }
    } catch (err) {
      console.warn("COA error:", err);
    }
  }

  // =========================================================================
  // COA INTERACTIVE PIPELINE STEPPER & FORWARDING CONTROLS
  // =========================================================================
  initPipelineStepper() {
    this.pipelineCycle = 1;
    this.pipelineStalls = 0;
    this.renderPipelineTable();
  }

  stepPipelineCycle() {
    this.pipelineCycle++;
    this.renderPipelineTable();
  }

  resetPipelineCycles() {
    this.pipelineCycle = 1;
    this.pipelineStalls = 0;
    this.renderPipelineTable();
  }

  renderPipelineTable() {
    const tbody = document.getElementById("pipeline-tbody");
    if (!tbody) return;
    tbody.innerHTML = "";

    const forwarding = document.getElementById("chk-data-forwarding")?.checked ?? true;
    let totalStalls = 0;
    const maxCycles = Math.max(6, this.pipelineCycle);

    for (let c = 1; c <= maxCycles; c++) {
      const tr = document.createElement("tr");
      let ifInstr = "--", idInstr = "--", exInstr = "--", memInstr = "--", wbInstr = "--";
      let action = "Normal Execution";

      if (forwarding) {
        if (c === 1) { ifInstr = "I1: MOV RCX, RBX"; }
        else if (c === 2) { ifInstr = "I2: SUB RCX, RAX"; idInstr = "I1: MOV"; }
        else if (c === 3) { ifInstr = "I3: CMP RCX, 20"; idInstr = "I2: SUB"; exInstr = "I1: MOV"; action = "EX->EX Bypass (RCX)"; }
        else if (c === 4) { ifInstr = "I4: JG  COOL_ON"; idInstr = "I3: CMP"; exInstr = "I2: SUB"; memInstr = "I1: MOV"; action = "EX->EX Bypass (RCX)"; }
        else if (c === 5) { ifInstr = "I5: MOV RDX, 0"; idInstr = "I4: JG";  exInstr = "I3: CMP"; memInstr = "I2: SUB"; wbInstr = "I1: MOV"; }
        else if (c === 6) { idInstr = "I5: MOV"; exInstr = "I4: JG"; memInstr = "I3: CMP"; wbInstr = "I2: SUB"; }
        else if (c === 7) { exInstr = "I5: MOV"; memInstr = "I4: JG"; wbInstr = "I3: CMP"; }
        else if (c === 8) { memInstr = "I5: MOV"; wbInstr = "I4: JG"; }
        else if (c >= 9) { wbInstr = "I5: MOV"; action = "Complete"; }
      } else {
        if (c === 1) { ifInstr = "I1: MOV RCX, RBX"; }
        else if (c === 2) { ifInstr = "I2: SUB RCX, RAX"; idInstr = "I1: MOV"; }
        else if (c === 3) { idInstr = "I2: STALL"; exInstr = "NOP (Bubble)"; memInstr = "I1: MOV"; action = "RAW Hazard (RCX) - Stall 1"; totalStalls++; }
        else if (c === 4) { idInstr = "I2: STALL"; exInstr = "NOP (Bubble)"; wbInstr = "I1: MOV"; action = "RAW Hazard (RCX) - Stall 2"; totalStalls++; }
        else if (c === 5) { exInstr = "I2: SUB"; memInstr = "NOP"; action = "Data from Register WB"; }
        else if (c === 6) { ifInstr = "I3: CMP"; idInstr = "NOP"; exInstr = "I2: SUB"; }
        else if (c === 7) { idInstr = "I3: STALL"; exInstr = "NOP (Bubble)"; memInstr = "I2: SUB"; action = "RAW Hazard (RCX) - Stall 3"; totalStalls++; }
        else if (c >= 8) { action = "Delayed Execution (Stalled)"; }
      }

      const isCurrent = (c === this.pipelineCycle);
      tr.innerHTML = `
        <td style="${isCurrent ? 'color:var(--amber); font-weight:bold;' : ''}">Cycle ${c} ${isCurrent ? '◀' : ''}</td>
        <td><span class="stage-tag if">${ifInstr}</span></td>
        <td><span class="stage-tag id">${idInstr}</span></td>
        <td><span class="stage-tag ex">${exInstr}</span></td>
        <td><span class="stage-tag mem">${memInstr}</span></td>
        <td><span class="stage-tag wb">${wbInstr}</span></td>
        <td style="font-size:11px; ${action.includes('Hazard') ? 'color:var(--rose);' : 'color:var(--emerald);'}">${action}</td>
      `;
      tbody.appendChild(tr);
    }

    this.pipelineStalls = totalStalls;
    const cycleMetric = document.getElementById("pipe-metric-cycle");
    const stallsMetric = document.getElementById("pipe-metric-stalls");
    const cpiMetric = document.getElementById("pipe-metric-cpi");

    if (cycleMetric) cycleMetric.textContent = this.pipelineCycle;
    if (stallsMetric) stallsMetric.textContent = this.pipelineStalls;
    if (cpiMetric) {
      const cpi = (this.pipelineCycle + this.pipelineStalls) / Math.max(1, Math.min(5, this.pipelineCycle));
      cpiMetric.textContent = cpi.toFixed(2);
    }
  }

  // =========================================================================
  // JAVA OOP & LIVE OUTPUT MIRROR
  // =========================================================================
  renderJavaDashboard() {
    this.zonesData.forEach((z) => {
      const prefix = z.zoneName.toLowerCase();
      const tempEl = document.getElementById(`java-${prefix}-temp`);
      const compEl = document.getElementById(`java-${prefix}-comp`);
      const statEl = document.getElementById(`java-${prefix}-status`);
      if (tempEl) tempEl.textContent = `${z.currentTemperature.toFixed(1)} °C`;
      if (compEl) compEl.textContent = z.compressorOn ? "ON (ACTIVE)" : "OFF (STANDBY)";
      if (statEl) {
        statEl.textContent = z.status;
        statEl.style.color = z.status === "CRITICAL" ? "var(--rose)" : z.status === "WARNING" ? "var(--amber)" : "var(--emerald)";
      }
    });
  }

  async fetchJavaLogs() {
    try {
      const res = await fetch("/api/logs");
      const logs = await res.json();
      const consoleEl = document.getElementById("java-log-console");
      if (consoleEl && Array.isArray(logs)) {
        consoleEl.innerHTML = "";
        logs.forEach((l) => {
          const row = document.createElement("div");
          row.className = "log-row";
          const tagClass = l.category.toLowerCase();
          row.innerHTML = `
            <span style="color:var(--muted);">${l.timestamp}</span>
            <span class="log-tag ${tagClass}">${l.category}</span>
            <span>${l.message}</span>
          `;
          consoleEl.appendChild(row);
        });
        consoleEl.scrollTop = consoleEl.scrollHeight;
      }
    } catch (err) {
      console.warn("Logs error:", err);
    }
  }

  async launchSwingDesktop() {
    try {
      const res = await fetch("/api/java/launch-swing", { method: "POST" });
      const data = await res.json().catch(() => null);
      this.showToast((data && data.message) || "Swing window launched", "success");
    } catch (err) {
      this.showToast("Error launching Swing window: " + err.message, "error");
    }
  }

  // =========================================================================
  // IOT BIG-DATA SENSOR ANALYTICS (1.41M RECORDS + PREDICTIVE FORECAST)
  // =========================================================================
  async loadAnalytics() {
    const sel1 = document.getElementById("analytics-sensor-select");
    const sel2 = document.getElementById("analytics-sensor-select-2");

    if (sel1 && sel1.options.length === 0) {
      for (let i = 1; i <= 9; i++) {
        const id = `SENSOR0${i}`;
        const opt = document.createElement("option");
        opt.value = id;
        opt.textContent = `${id} (${i <= 3 ? "Freezer" : i <= 6 ? "Chiller" : "Ambient"})`;
        sel1.appendChild(opt);
      }
      sel1.value = this.selectedSensorId;
    }

    if (sel2 && sel2.options.length <= 1) {
      for (let i = 1; i <= 9; i++) {
        const id = `SENSOR0${i}`;
        const opt = document.createElement("option");
        opt.value = id;
        opt.textContent = `${id} (${i <= 3 ? "Freezer" : i <= 6 ? "Chiller" : "Ambient"})`;
        sel2.appendChild(opt);
      }
      sel2.value = this.secondarySensorId || "none";
    }

    try {
      // 1. Fetch primary downsampled points
      const res = await fetch(`/api/sensors/downsampled?sensorId=${this.selectedSensorId}&maxPoints=500`);
      const primaryPoints = await res.json().catch(() => []);

      // 2. Fetch secondary downsampled points if selected
      let secondaryPoints = null;
      if (this.secondarySensorId && this.secondarySensorId !== "none" && this.secondarySensorId !== this.selectedSensorId) {
        const res2 = await fetch(`/api/sensors/downsampled?sensorId=${this.secondarySensorId}&maxPoints=500`);
        secondaryPoints = await res2.json().catch(() => null);
      }

      // 3. Fetch linear regression drift forecast
      const fres = await fetch(`/api/sensors/forecast?sensorId=${this.selectedSensorId}`);
      const forecastData = await fres.json().catch(() => null);

      if (forecastData) {
        const slopeEl = document.getElementById("forecast-slope");
        const r2El = document.getElementById("forecast-r2");
        const breachEl = document.getElementById("forecast-breach-time");
        const riskBadge = document.getElementById("forecast-risk-badge");

        if (slopeEl) slopeEl.textContent = `${forecastData.slopeBeta1 > 0 ? "+" : ""}${forecastData.slopeBeta1.toFixed(3)} °C/hr`;
        if (r2El) r2El.textContent = forecastData.rSquared.toFixed(3);
        if (breachEl) {
          breachEl.textContent = forecastData.stepsToBreach >= 0 ? `${forecastData.stepsToBreach} hrs` : forecastData.breachRisk;
          breachEl.style.color = forecastData.stepsToBreach >= 0 && forecastData.stepsToBreach < 24 ? "var(--rose)" : "var(--emerald)";
        }
        if (riskBadge) {
          riskBadge.textContent = "Risk: " + forecastData.breachRisk;
          riskBadge.style.color = forecastData.breachRisk === "HIGH" || forecastData.breachRisk === "CRITICAL" ? "var(--rose)" : forecastData.breachRisk === "MEDIUM" ? "var(--amber)" : "var(--emerald)";
        }
      }

      // 4. Render dual overlay chart with trendline and interactive hover tooltips
      this.renderAnalyticsChart(primaryPoints, secondaryPoints, forecastData);

      // 5. Anomalies & Summary
      const ares = await fetch(`/api/sensors/anomalies?sensorId=${this.selectedSensorId}`);
      const anomalies = await ares.json().catch(() => []);
      this.renderAnalyticsAnomalies(anomalies);

      const sres = await fetch("/api/sensors/summary");
      const summaries = await sres.json().catch(() => []);
      const currentSum = summaries.find((s) => s.sensorId === this.selectedSensorId);
      if (currentSum) {
        document.getElementById("stat-total-records").textContent = currentSum.totalRecords?.toLocaleString() || "1,411,515";
        document.getElementById("stat-avg-temp").textContent = `${currentSum.avgTemperature?.toFixed(1) || "--"} °C`;
        document.getElementById("stat-avg-hum").textContent = `${currentSum.avgHumidity?.toFixed(1) || "--"} %`;
      }
      document.getElementById("stat-anomaly-count").textContent = anomalies.length;
    } catch (err) {
      console.warn("Analytics error:", err);
    }
  }

  renderAnalyticsChart(points, secondaryPoints, forecast) {
    const svg = document.getElementById("analytics-chart-svg");
    if (!svg || !points || points.length === 0) return;
    svg.innerHTML = "";

    const w = 900, h = 240, padding = 45;
    const allTemps = points.map((p) => p.temperature).filter((t) => t !== null && !isNaN(t));
    if (secondaryPoints) {
      secondaryPoints.forEach((p) => {
        if (p.temperature !== null && !isNaN(p.temperature)) allTemps.push(p.temperature);
      });
    }

    if (allTemps.length === 0) return;

    const minT = Math.min(...allTemps) - 2;
    const maxT = Math.max(...allTemps) + 2;

    const getX = (i, total) => padding + (i / Math.max(1, total - 1)) * (w - 2 * padding);
    const getY = (t) => h - padding - ((t - minT) / Math.max(1, maxT - minT)) * (h - 2 * padding);

    // Draw grid lines
    let gridHtml = "";
    for (let i = 0; i <= 4; i++) {
      const tempVal = minT + (i / 4) * (maxT - minT);
      const y = getY(tempVal);
      gridHtml += `<line x1="${padding}" y1="${y}" x2="${w - padding}" y2="${y}" stroke="rgba(255,255,255,0.08)" />`;
      gridHtml += `<text x="5" y="${y + 4}" fill="#94a3b8" font-size="10">${tempVal.toFixed(1)}°C</text>`;
    }

    // Primary Sensor Path (Cyan)
    let pathD = "";
    points.forEach((p, i) => {
      if (p.temperature !== null) {
        const x = getX(i, points.length);
        const y = getY(p.temperature);
        pathD += (pathD === "" ? `M ${x} ${y}` : ` L ${x} ${y}`);
      }
    });

    // Secondary Sensor Path (Amber)
    let secPathD = "";
    if (secondaryPoints && secondaryPoints.length > 0) {
      secondaryPoints.forEach((p, i) => {
        if (p.temperature !== null) {
          const x = getX(i, secondaryPoints.length);
          const y = getY(p.temperature);
          secPathD += (secPathD === "" ? `M ${x} ${y}` : ` L ${x} ${y}`);
        }
      });
    }

    // Linear Regression Trendline (Dashed Purple)
    let trendlineHtml = "";
    if (forecast && forecast.slopeBeta1 !== undefined) {
      const startTemp = forecast.interceptBeta0;
      const endTemp = forecast.interceptBeta0 + forecast.slopeBeta1 * points.length;
      const x1 = getX(0, points.length);
      const y1 = getY(startTemp);
      const x2 = getX(points.length - 1, points.length);
      const y2 = getY(endTemp);
      trendlineHtml = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#c084fc" stroke-width="2" stroke-dasharray="6,4" />`;
    }

    svg.innerHTML = `
      ${gridHtml}
      ${trendlineHtml}
      <path d="${pathD}" fill="none" stroke="#06b6d4" stroke-width="2.5" />
      ${secPathD ? `<path d="${secPathD}" fill="none" stroke="#f59e0b" stroke-width="2.5" />` : ''}
      <line id="crosshair-x" x1="0" y1="${padding}" x2="0" y2="${h - padding}" stroke="#94a3b8" stroke-dasharray="3,3" style="display:none;" />
    `;

    // Interactive Hover Tooltip
    const tooltip = document.getElementById("chart-tooltip");
    const crosshair = svg.querySelector("#crosshair-x");

    svg.onmousemove = (e) => {
      const rect = svg.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const relX = (mouseX / rect.width) * w;

      if (relX >= padding && relX <= w - padding) {
        const frac = (relX - padding) / (w - 2 * padding);
        const idx = Math.min(points.length - 1, Math.max(0, Math.round(frac * (points.length - 1))));
        const p = points[idx];

        if (p && tooltip) {
          if (crosshair) {
            crosshair.setAttribute("x1", relX);
            crosshair.setAttribute("x2", relX);
            crosshair.style.display = "block";
          }
          tooltip.style.display = "block";
          tooltip.style.left = `${e.clientX - rect.left + 15}px`;
          tooltip.style.top = `${e.clientY - rect.top - 35}px`;
          let html = `<strong>${this.selectedSensorId}</strong>: ${p.temperature !== null ? p.temperature.toFixed(2) : '--'}°C (${p.humidity !== null ? p.humidity.toFixed(0) : '--'}% RH)<br><span style="color:#64748b; font-size:10px;">${p.timestamp || 'Recorded Time'}</span>`;
          if (secondaryPoints && secondaryPoints[idx]) {
            const sp = secondaryPoints[idx];
            html += `<br><strong style="color:var(--amber);">${this.secondarySensorId}</strong>: ${sp.temperature !== null ? sp.temperature.toFixed(2) : '--'}°C`;
          }
          tooltip.innerHTML = html;
        }
      }
    };

    svg.onmouseleave = () => {
      if (tooltip) tooltip.style.display = "none";
      if (crosshair) crosshair.style.display = "none";
    };

    const badge = document.getElementById("analytics-perf-badge");
    if (badge) {
      badge.textContent = `Primary: ${points.length} pts ${secondaryPoints ? `| Secondary: ${secondaryPoints.length} pts` : ''} | Drift Trendline Active`;
    }
  }

  renderAnalyticsAnomalies(anomalies) {
    const list = document.getElementById("analytics-anomalies-list");
    if (!list) return;
    list.innerHTML = "";

    if (!anomalies || anomalies.length === 0) {
      list.innerHTML = '<div style="font-size:12px; color:var(--emerald); padding:6px;">No statistical anomalies detected in current slice.</div>';
      return;
    }

    anomalies.forEach((a) => {
      const item = document.createElement("div");
      item.style.cssText = "display:flex; justify-content:space-between; align-items:center; padding:6px 0; border-bottom:1px solid rgba(255,255,255,0.05); font-size:11px;";
      item.innerHTML = `
        <div>
          <strong style="color:var(--rose);">[${a.severity}]</strong> ${a.reason}
          <div style="font-size:10px; color:var(--muted);">${a.reading.timestamp}</div>
        </div>
        <div style="font-family:monospace; color:var(--amber); font-weight:700;">Val: ${a.value !== null ? a.value.toFixed(1) : "NULL"}</div>
      `;
      list.appendChild(item);
    });
  }

  // =========================================================================
  // ENTERPRISE ALERT CENTER & ENERGY COST TRACKER
  // =========================================================================

  renderCoaEnergyCard() {
    const breakdownEl = document.getElementById("coa-energy-breakdown");
    const totalEl = document.getElementById("coa-total-energy-cost");
    const svg = document.getElementById("coa-energy-svg");
    if (!breakdownEl || !this.zonesData || this.zonesData.length === 0) return;

    let totalBill = 0;
    const colors = { Freezer: "#38bdf8", Chiller: "#10b981", Ambient: "#f43f5e" };
    breakdownEl.innerHTML = this.zonesData.map((z) => {
      const cost = z.energyCostInr ?? 0;
      const kwh = z.energyKwh ?? (z.registers ? z.registers.R4_energy : 0);
      const duty = z.compressorDutyCyclePercent ?? 0;
      const sav = z.hysteresisSavingsInr ?? 0;
      totalBill += cost;
      const c = colors[z.zoneName] || "#38bdf8";
      return `
        <div style="background:rgba(0,0,0,0.3); border:1px solid var(--line); border-top:2px solid ${c}; border-radius:6px; padding:8px;">
          <div style="font-size:11px; font-weight:700; color:${c};">${z.zoneName}</div>
          <div style="font-size:15px; font-weight:700; color:#fff; margin:2px 0;">₹${cost.toFixed(2)}</div>
          <div style="font-size:10px; color:var(--muted);">${kwh.toFixed(2)} kWh · Duty ${duty.toFixed(0)}%</div>
          <div style="font-size:10px; color:var(--emerald);">Saved: ₹${sav.toFixed(2)}</div>
        </div>
      `;
    }).join("");

    if (totalEl) totalEl.textContent = `₹${totalBill.toFixed(2)}`;

    if (svg) {
      const maxKwh = Math.max(0.5, ...this.zonesData.map((z) => z.energyKwh ?? (z.registers ? z.registers.R4_energy : 0)));
      const w = 360, h = 125, barW = 64, gap = 34, startX = 46;
      let bars = `<line x1="25" y1="98" x2="340" y2="98" stroke="#1e293b" stroke-width="1"/>`;
      this.zonesData.forEach((z, idx) => {
        const kwh = z.energyKwh ?? (z.registers ? z.registers.R4_energy : 0);
        const bh = Math.max(4, (kwh / maxKwh) * 72);
        const x = startX + idx * (barW + gap);
        const y = 98 - bh;
        const c = colors[z.zoneName] || "#38bdf8";
        bars += `
          <rect x="${x}" y="${y}" width="${barW}" height="${bh}" rx="4" fill="${c}" fill-opacity="0.82"></rect>
          <text x="${x + barW / 2}" y="${y - 4}" text-anchor="middle" fill="#e2e8f0" font-size="10" font-family="monospace">${kwh.toFixed(2)} kWh</text>
          <text x="${x + barW / 2}" y="114" text-anchor="middle" fill="#94a3b8" font-size="10">${z.zoneName}</text>
        `;
      });
      svg.innerHTML = bars;
    }
  }

  toggleAlertCenter() {
    const drawer = document.getElementById("alert-center-drawer");
    if (!drawer) return;
    const isHidden = drawer.style.display === "none" || drawer.style.display === "";
    drawer.style.display = isHidden ? "flex" : "none";
    if (isHidden) this.fetchAlerts();
  }

  async fetchAlerts() {
    try {
      const res = await fetch("/api/alerts");
      const data = await res.json().catch(() => null);
      if (data) this.renderAlertCenter(data);
    } catch (err) {
      console.warn("Alerts fetch error:", err);
    }
  }

  renderAlertCenter(data) {
    const badge = document.getElementById("alert-unread-badge");
    const drawerCount = document.getElementById("alert-drawer-count");
    const listEl = document.getElementById("alert-center-list");
    const unread = data.unreadCount || 0;

    if (badge) {
      badge.textContent = unread;
      badge.style.display = unread > 0 ? "inline-block" : "none";
    }
    if (drawerCount) {
      drawerCount.textContent = `${unread} unread`;
    }
    if (!listEl) return;

    const alerts = data.alerts || [];
    if (alerts.length === 0) {
      listEl.innerHTML = `<div style="padding:18px; text-align:center; font-size:12px; color:var(--emerald);">All warehouse zones and batches are nominal. No active alerts.</div>`;
      return;
    }

    listEl.innerHTML = alerts.map((a) => {
      const sevColor = a.severity === "CRITICAL" ? "var(--rose)" : (a.severity === "WARNING" ? "var(--amber)" : "var(--cyan)");
      const isResolved = a.status === "RESOLVED";
      const isAck = a.status === "ACKNOWLEDGED";
      const opacity = isResolved ? "0.5" : "1";
      return `
        <div style="opacity:${opacity}; background:rgba(0,0,0,0.32); border:1px solid var(--line); border-left:3px solid ${sevColor}; border-radius:6px; padding:9px 10px; font-size:12px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <span style="font-weight:700; color:${sevColor}; font-size:11px;">${a.severity} · ${a.type}</span>
            <span style="font-size:10px; color:var(--muted); font-family:monospace;">${a.timestamp || ""}</span>
          </div>
          <div style="color:#e2e8f0; margin-bottom:6px; line-height:1.35;">${a.message}</div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
            <span style="font-size:10px; color:var(--muted);">Zone: <strong>${a.zoneName || "--"}</strong>${a.batchId ? ` · Batch: <strong>${a.batchId}</strong>` : ""} · <em>${a.status}</em></span>
            <div style="display:flex; gap:4px;">
              <button class="btn btn-secondary" style="padding:2px 7px; font-size:10px;" onclick="window.controller.locateAlertIn3D('${a.zoneName || ""}', '${a.batchId || ""}')">Locate in 3D</button>
              ${!isAck && !isResolved ? `<button class="btn btn-secondary" style="padding:2px 7px; font-size:10px; color:var(--amber); border-color:rgba(245,158,11,0.5);" onclick="window.controller.acknowledgeAlert('${a.id}')">Acknowledge</button>` : ""}
              ${!isResolved ? `<button class="btn btn-secondary" style="padding:2px 7px; font-size:10px; color:var(--emerald); border-color:rgba(16,185,129,0.5);" onclick="window.controller.resolveAlert('${a.id}')">Resolve</button>` : ""}
            </div>
          </div>
        </div>
      `;
    }).join("");
  }

  async acknowledgeAlert(id, all = false) {
    try {
      const res = await fetch("/api/alerts/acknowledge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(all ? { all: true } : { id })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        this.renderAlertCenter(data);
        this.showToast(all ? "All active alerts acknowledged" : "Alert acknowledged", "info");
      }
    } catch (err) {
      this.showToast("Failed to acknowledge alert: " + err.message, "error");
    }
  }

  async resolveAlert(id) {
    try {
      const res = await fetch("/api/alerts/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        this.renderAlertCenter(data);
        this.showToast("Alert marked resolved", "success");
      }
    } catch (err) {
      this.showToast("Failed to resolve alert: " + err.message, "error");
    }
  }

  locateAlertIn3D(zoneName, batchId) {
    const drawer = document.getElementById("alert-center-drawer");
    if (drawer) drawer.style.display = "none";
    this.switchTab("studio");
    if (batchId) {
      this.inspectBatchById(batchId);
    } else if (zoneName) {
      this.openZoneInspector(zoneName);
    }
  }
}

// Global Application Instantiation
window.addEventListener("DOMContentLoaded", () => {
  window.twin = new TwinController();
  window.controller = window.twin;
});
