/**
 * ColdFlow Warehouse Management | Universal Cross-Platform Controller
 * Orchestrates 10 Industrial SaaS Workspaces, 3D Digital Twin, Offline Sync Queue,
 * JWT RBAC Authentication, Live SSE + Polling, and DSA/COA/Java OOP Studios.
 */

class TwinController {
  constructor() {
    this.platform = new ColdFlowPlatformBridge();
    this.offlineSync = new ColdFlowOfflineSync();
    this.warehouse = null;

    this.zonesData = [];
    this.inventoryData = [];
    this.overviewData = null;
    this.alertsData = { alerts: [], unreadCount: 0, totalCount: 0 };
    this.dispatchesData = [];
    this.nextFefoBatch = null;

    this.selectedBatch = null;
    this.selectedZone = null;
    this.selectedSensorId = "SENSOR01";
    this.secondarySensorId = "none";
    this.activeTab = "overview";
    this.activeSubTab = "rep-executive";
    this.dllDirection = "forward";
    this.heatmapMode = false;
    this.animState = null;
    this.pipelineCycle = 1;
    this.dispatchStackDepth = 0;

    // Live chart history (strictly populated from real backend updates; never pre-seeded with fake points)
    this.simCycleCounter = 0;
    this.tempHistory = [];

    this.authToken = localStorage.getItem("coldflow_auth_token") || null;
    this.currentUser = null;
    this.authMode = "login"; // "login" | "setup"
    this.isOnline = navigator.onLine;
    this.sseConnected = false;
    this.eventSource = null;
    this.sseReconnectTimer = null;
    this.sseBackoffMs = 2000;
    this.lastAlertIdsNotified = new Set();

    this.tabMeta = {
      overview: { title: "Operations Overview", sub: "Real-Time Warehouse KPIs & Health Telemetry" },
      studio: { title: "3D Warehouse Digital Twin", sub: "Interactive WebGL Facility, Racks, AGV & Thermal Heatmap" },
      monitoring: { title: "Live Telemetry & Hardware Monitor", sub: "Real-Time Zone Stream, COA Registers & IoT Ingest" },
      inventory: { title: "Inventory Management (FEFO)", sub: "Synchronized Multi-Device Batch Ledger" },
      zones: { title: "Warehouse Storage Zones", sub: "Setpoints, Compressor Duty Cycles & Energy Cost" },
      analytics: { title: "Temperature Analytics", sub: "1.41M-Row Historical Sensor Downsampling & Drift Forecast" },
      anomalies: { title: "Anomaly Detection & Alerts", sub: "Statistical Z-Score Scanner & Alert Triage" },
      dispatch: { title: "Dispatch Management", sub: "FEFO Priority Queue, LIFO Stack Undo & Audit Trail" },
      reports: { title: "Reports & Engineering Studio", sub: "Executive Compliance Exports + DSA / COA / Java OOP" },
      settings: { title: "Settings & Offline Sync", sub: "Server Endpoint, 3D Quality, Notifications & Conflict Queue" }
    };

    this.init();
  }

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
    setTimeout(() => { if (toast.parentNode) toast.remove(); }, 4500);
  }

  async init() {
    window.controller = this;

    // 1. Update platform badge & settings defaults
    const platBadge = document.getElementById("platform-runtime-badge");
    if (platBadge) platBadge.textContent = this.platform.platform.replace("CAPACITOR_", "").replace("_WINDOWS", "");

    const qualitySel = document.getElementById("twin-quality-select");
    const settingsQualSel = document.getElementById("settings-3d-quality");
    const savedQual = localStorage.getItem("coldflow_3d_quality") || "auto";
    if (qualitySel) qualitySel.value = savedQual;
    if (settingsQualSel) settingsQualSel.value = savedQual;

    const apiInput = document.getElementById("settings-api-url");
    if (apiInput) apiInput.value = localStorage.getItem("coldflow_api_base_url") || "";
    const authApiInput = document.getElementById("auth-api-url");
    if (authApiInput) authApiInput.value = localStorage.getItem("coldflow_api_base_url") || "";

    // 2. Wire Platform Callbacks (PWA install, network, Android back button)
    this.platform.onInstallAvailableCallback = (avail) => {
      const topBtn = document.getElementById("btn-install-app");
      if (topBtn) topBtn.style.display = avail ? "inline-flex" : "none";
    };
    this.platform.onNetworkChangeCallback = (online) => {
      this.isOnline = online;
      this.updateConnectionBanner();
      if (online && this.authToken) {
        this.syncOfflineQueue();
        this.initEventStream();
      }
    };
    this.platform.onBackButtonCallback = () => this.handleHardwareBackButton();

    // 3. Initialize 3D Warehouse
    const viewport = document.getElementById("warehouse-viewport");
    if (viewport) {
      this.warehouse = new Warehouse3D(viewport, (item) => this.handle3DSelection(item));
    }

    // 4. Setup Listeners & Simulators
    this.setupEventListeners();
    this.initDsaAnimator();
    this.initPipelineStepper();
    this.renderSyncQueueStatus();

    // 5. Load cached offline snapshot immediately so offline launch still displays last synced state
    this.hydrateFromOfflineSnapshot();

    // 6. Check Auth & Boot Live Session
    await this.checkAuthAndBoot();

    // 7. Periodic Heartbeat + Polling Fallback
    setInterval(() => {
      if (this.isOnline) {
        fetch(this.platform.resolveUrl("/api/heartbeat"), { method: "POST" }).catch(() => {});
      }
    }, 5000);
    setInterval(() => this.pollLiveState(), 4000);
  }

  handleHardwareBackButton() {
    const openModal = Array.from(document.querySelectorAll(".modal-overlay"))
      .find((m) => m.id !== "auth-gate-modal" && m.style.display === "flex");
    if (openModal) {
      openModal.style.display = "none";
      return true;
    }
    const sidebar = document.getElementById("app-sidebar");
    if (sidebar && sidebar.classList.contains("open")) {
      this.toggleMobileDrawer(false);
      return true;
    }
    if (this.activeTab !== "overview") {
      this.switchTab("overview");
      return true;
    }
    return false;
  }

  // =========================================================================
  // AUTHENTICATED FETCH & SESSION MANAGEMENT
  // =========================================================================

  async apiFetch(path, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (this.authToken) {
      headers["Authorization"] = `Bearer ${this.authToken}`;
    }
    const res = await fetch(this.platform.resolveUrl(path), Object.assign({}, options, { headers }));
    let data = null;
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/json")) {
      data = await res.json().catch(() => null);
    } else {
      const txt = await res.text().catch(() => "");
      try { data = JSON.parse(txt); } catch (_) { data = txt; }
    }

    if (res.status === 401 && path !== "/api/auth/login" && path !== "/api/auth/register-initial-admin") {
      this.handleUnauthorized();
    }
    return {
      ok: res.ok,
      status: res.status,
      data,
      dataSource: res.headers.get("X-ColdFlow-Data-Source") || res.headers.get("X-ColdFlow-Telemetry-Mode") || null
    };
  }

  handleUnauthorized() {
    this.authToken = null;
    this.currentUser = null;
    localStorage.removeItem("coldflow_auth_token");
    this.closeEventStream();
    this.showAuthModal("login");
  }

  async checkAuthAndBoot() {
    try {
      const statusRes = await fetch(this.platform.resolveUrl("/api/auth/status"));
      const status = await statusRes.json().catch(() => null);
      if (!status) throw new Error("Server unreachable");

      this.isOnline = true;
      this.updateConnectionBanner();

      if (!status.authEnabled) {
        this.currentUser = { username: "local-operator", displayName: "Local Operator", role: "ADMIN" };
        this.hideAuthModal();
        await this.bootAuthenticatedSession();
        return;
      }

      if (!status.initialized) {
        this.showAuthModal("setup");
        return;
      }

      if (this.authToken) {
        const me = await this.apiFetch("/api/auth/me");
        if (me.ok && me.data?.user) {
          this.currentUser = me.data.user;
          this.hideAuthModal();
          await this.bootAuthenticatedSession();
          return;
        }
      }
      this.showAuthModal("login");
    } catch (_) {
      this.isOnline = false;
      this.updateConnectionBanner();
      if (this.authToken) {
        this.hideAuthModal();
        this.showToast("Offline mode: showing last synchronized warehouse snapshot.", "warn");
      } else {
        this.showAuthModal("login");
        const errEl = document.getElementById("auth-error-msg");
        if (errEl) {
          errEl.style.display = "block";
          errEl.textContent = "Backend server unreachable at " + (this.platform.getApiBaseUrl() || window.location.origin) + ". Check connection or Server Endpoint below.";
        }
      }
    }
  }

  showAuthModal(mode = "login") {
    this.authMode = mode;
    const modal = document.getElementById("auth-gate-modal");
    const title = document.getElementById("auth-modal-title");
    const sub = document.getElementById("auth-modal-subtitle");
    const dispGroup = document.getElementById("auth-displayname-group");
    const btn = document.getElementById("btn-auth-submit");
    const errEl = document.getElementById("auth-error-msg");
    if (errEl) errEl.style.display = "none";

    if (mode === "setup") {
      if (title) title.textContent = "Initial Administrator Setup";
      if (sub) sub.textContent = "Create the first ColdFlow Admin account (password 8+ characters).";
      if (dispGroup) dispGroup.style.display = "flex";
      if (btn) btn.textContent = "Create Admin & Launch";
    } else {
      if (title) title.textContent = "Sign In to ColdFlow";
      if (sub) sub.textContent = "Centralized Cold-Chain Digital Twin & WMS";
      if (dispGroup) dispGroup.style.display = "none";
      if (btn) btn.textContent = "Sign In";
    }
    if (modal) modal.style.display = "flex";
  }

  hideAuthModal() {
    const modal = document.getElementById("auth-gate-modal");
    if (modal) modal.style.display = "none";
    this.renderUserChip();
  }

  renderUserChip() {
    const chip = document.getElementById("user-account-chip");
    const nameEl = document.getElementById("user-chip-name");
    const roleEl = document.getElementById("user-chip-role");
    const adminPanel = document.getElementById("admin-create-user-panel");
    const acctInfo = document.getElementById("settings-account-info");

    if (this.currentUser) {
      if (chip) chip.style.display = "inline-flex";
      if (nameEl) nameEl.textContent = this.currentUser.displayName || this.currentUser.username;
      if (roleEl) roleEl.textContent = this.currentUser.role;
      if (adminPanel) adminPanel.style.display = this.currentUser.role === "ADMIN" ? "block" : "none";
      if (acctInfo) {
        acctInfo.innerHTML = `
          <div><span>Username:</span><strong>${this.escapeHtml(this.currentUser.username)}</strong></div>
          <div><span>Display Name:</span><strong>${this.escapeHtml(this.currentUser.displayName || "--")}</strong></div>
          <div><span>Role:</span><strong class="text-cyan">${this.escapeHtml(this.currentUser.role)}</strong></div>
        `;
      }
    } else if (chip) {
      chip.style.display = "none";
    }
  }

  async submitAuthForm(e) {
    e.preventDefault();
    const errEl = document.getElementById("auth-error-msg");
    if (errEl) errEl.style.display = "none";

    const customUrl = document.getElementById("auth-api-url")?.value?.trim();
    if (customUrl !== undefined) {
      this.platform.setApiBaseUrl(customUrl);
      const settingsApi = document.getElementById("settings-api-url");
      if (settingsApi) settingsApi.value = customUrl;
    }

    const username = document.getElementById("auth-username")?.value?.trim() || "";
    const password = document.getElementById("auth-password")?.value || "";
    const displayName = document.getElementById("auth-displayname")?.value?.trim() || "";

    const endpoint = this.authMode === "setup" ? "/api/auth/register-initial-admin" : "/api/auth/login";
    try {
      const res = await fetch(this.platform.resolveUrl(endpoint), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password, displayName })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.token) {
        this.authToken = data.token;
        this.currentUser = data.user;
        localStorage.setItem("coldflow_auth_token", this.authToken);
        document.getElementById("auth-password").value = "";
        this.hideAuthModal();
        this.showToast(`Signed in as ${data.user.displayName || data.user.username} (${data.user.role})`, "success");
        await this.bootAuthenticatedSession();
      } else {
        if (errEl) {
          errEl.style.display = "block";
          errEl.textContent = data?.message || "Authentication failed.";
        }
      }
    } catch (err) {
      if (errEl) {
        errEl.style.display = "block";
        errEl.textContent = "Network error connecting to backend: " + (err.message || err);
      }
    }
  }

  async bootAuthenticatedSession() {
    this.initEventStream();
    await this.syncOfflineQueue(true);
    await Promise.all([
      this.fetchHealth(),
      this.fetchOverview(),
      this.fetchZones(),
      this.fetchInventory(),
      this.fetchAlerts(),
      this.fetchDispatches()
    ]);
    this.renderUserChip();
    this.updateConnectionBanner();
  }

  logout() {
    this.handleUnauthorized();
    this.showToast("Signed out of ColdFlow.", "info");
  }

  // =========================================================================
  // NAVIGATION & EVENT LISTENERS
  // =========================================================================

  setupEventListeners() {
    // Sidebar + Mobile Bottom Nav
    document.querySelectorAll("#sidebar-nav-list .nav-item, #mobile-bottom-nav .mobile-nav-btn[data-tab]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const tab = e.currentTarget.dataset.tab;
        if (tab) {
          this.switchTab(tab);
          this.toggleMobileDrawer(false);
        }
      });
    });

    document.getElementById("btn-mobile-menu")?.addEventListener("click", () => this.toggleMobileDrawer(true));
    document.getElementById("btn-mobile-more")?.addEventListener("click", () => this.toggleMobileDrawer(true));
    document.getElementById("btn-close-sidebar")?.addEventListener("click", () => this.toggleMobileDrawer(false));
    document.getElementById("sidebar-backdrop")?.addEventListener("click", () => this.toggleMobileDrawer(false));

    // Subtabs inside Reports & Engineering Studio
    document.querySelectorAll(".subtab-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => this.switchSubTab(e.currentTarget.dataset.subtab));
    });

    // Overview & Quick Actions
    document.getElementById("btn-overview-refresh")?.addEventListener("click", () => this.pollLiveState(true));
    document.getElementById("btn-overview-twin")?.addEventListener("click", () => this.switchTab("studio"));
    document.getElementById("btn-ov-dispatch-next")?.addEventListener("click", () => this.dispatchFefoBatch());
    document.querySelectorAll("[data-zone-jump]").forEach((el) => {
      el.addEventListener("click", () => {
        const z = el.getAttribute("data-zone-jump");
        this.switchTab("studio");
        this.openZoneInspector(z);
      });
    });

    // Auth Form & Logout
    document.getElementById("form-auth-login")?.addEventListener("submit", (e) => this.submitAuthForm(e));
    document.getElementById("btn-logout-chip")?.addEventListener("click", () => this.logout());
    document.getElementById("btn-settings-logout")?.addEventListener("click", () => this.logout());

    // Inventory & Dispatch Actions
    document.getElementById("btn-sidebar-add-batch")?.addEventListener("click", () => this.openAddBatchModal());
    document.getElementById("btn-sidebar-dispatch")?.addEventListener("click", () => this.dispatchFefoBatch());
    document.getElementById("btn-add-batch")?.addEventListener("click", () => this.openAddBatchModal());
    document.getElementById("btn-inv-add")?.addEventListener("click", () => this.openAddBatchModal());
    document.getElementById("btn-inv-sync")?.addEventListener("click", () => this.syncInventoryFromServer());
    document.getElementById("btn-inv-dispatch")?.addEventListener("click", () => this.dispatchFefoBatch());
    document.getElementById("btn-dispatch-fefo")?.addEventListener("click", () => this.dispatchFefoBatch());
    document.getElementById("btn-disp-execute")?.addEventListener("click", () => this.dispatchFefoBatch());
    document.getElementById("btn-undo-dispatch")?.addEventListener("click", () => this.undoLastDispatch());
    document.getElementById("btn-disp-undo")?.addEventListener("click", () => this.undoLastDispatch());
    document.getElementById("btn-view-inventory")?.addEventListener("click", () => this.openInventoryModal());

    // Filters
    document.getElementById("inventory-modal-search")?.addEventListener("input", () => this.renderInventoryModalTable());
    document.getElementById("inventory-modal-zone")?.addEventListener("change", () => this.renderInventoryModalTable());
    document.getElementById("inv-page-search")?.addEventListener("input", () => this.renderInventoryPage());
    document.getElementById("inv-page-zone")?.addEventListener("change", () => this.renderInventoryPage());
    document.getElementById("select-zone-name")?.addEventListener("change", () => this.updateInboundCapacityBanner());

    // Simulation & Monitoring
    document.getElementById("btn-cycle-sim")?.addEventListener("click", () => this.triggerSimulationCycle());
    document.getElementById("btn-mon-cycle")?.addEventListener("click", () => this.triggerSimulationCycle());
    document.getElementById("btn-zones-refresh")?.addEventListener("click", () => this.fetchZones());
    document.getElementById("form-hw-ingest")?.addEventListener("submit", (e) => this.submitHardwareIngest(e));

    // Alerts
    document.getElementById("btn-alert-center")?.addEventListener("click", () => this.toggleAlertCenter());
    document.getElementById("btn-close-alert-drawer")?.addEventListener("click", () => {
      const d = document.getElementById("alert-center-drawer");
      if (d) d.style.display = "none";
    });
    document.getElementById("btn-ack-all-alerts")?.addEventListener("click", () => this.acknowledgeAlert(null, true));
    document.getElementById("btn-anom-ack-all")?.addEventListener("click", () => this.acknowledgeAlert(null, true));
    document.getElementById("btn-anom-refresh")?.addEventListener("click", () => { this.fetchAlerts(); this.runAnomalyScan(); });
    document.getElementById("btn-run-anomaly-scan")?.addEventListener("click", () => this.runAnomalyScan());

    // Export Reports
    document.getElementById("btn-export-audit")?.addEventListener("click", () => this.downloadExport("csv"));
    document.getElementById("btn-export-json")?.addEventListener("click", () => this.downloadExport("json"));

    // 3D Controls & Quality
    document.getElementById("twin-quality-select")?.addEventListener("change", (e) => this.applyQualityPreference(e.target.value));
    document.getElementById("settings-3d-quality")?.addEventListener("change", (e) => this.applyQualityPreference(e.target.value));
    document.getElementById("btn-toggle-heatmap")?.addEventListener("click", (e) => {
      this.heatmapMode = !this.heatmapMode;
      if (this.warehouse) this.warehouse.toggleHeatmap(this.heatmapMode);
      e.currentTarget.classList.toggle("active", this.heatmapMode);
    });
    document.querySelectorAll(".camera-btn").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        document.querySelectorAll(".camera-btn").forEach((b) => b.classList.remove("active"));
        e.currentTarget.classList.add("active");
        const view = e.currentTarget.dataset.view;
        const preset = e.currentTarget.dataset.camera;
        if (view && this.warehouse) this.warehouse.setViewMode(view);
        else if (preset) this.switchCameraPreset(preset);
      });
    });

    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
      if (this.activeTab !== "studio" || !this.warehouse) return;
      const key = e.key.toLowerCase();
      if (key === "p") { this.warehouse.setViewMode("perspective"); this.updateCameraBtnActive("perspective"); }
      else if (key === "t") { this.warehouse.setViewMode("ortho-top"); this.updateCameraBtnActive("ortho-top"); }
      else if (key === "f") { this.warehouse.setViewMode("ortho-front"); this.updateCameraBtnActive("ortho-front"); }
      else if (key === "c") { this.toggleMinimapClipping(); }
    });

    document.getElementById("btn-open-cg-panel")?.addEventListener("click", () => {
      const panel = document.getElementById("cg-controls-panel");
      if (panel) panel.style.display = panel.style.display === "none" ? "block" : "none";
    });
    document.getElementById("btn-close-cg-panel")?.addEventListener("click", () => {
      const panel = document.getElementById("cg-controls-panel");
      if (panel) panel.style.display = "none";
    });

    const updateTransforms = () => {
      if (!this.warehouse) return;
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
    ["slider-tx", "slider-tz", "slider-ry", "slider-s"].forEach((id) => document.getElementById(id)?.addEventListener("input", updateTransforms));
    document.getElementById("cg-transform-target")?.addEventListener("change", updateTransforms);
    document.getElementById("btn-toggle-clip-minimap")?.addEventListener("click", () => this.toggleMinimapClipping());
    document.getElementById("slider-ambient-light")?.addEventListener("input", (e) => this.warehouse?.setAmbientIntensity(e.target.value));
    document.getElementById("slider-spot-light")?.addEventListener("input", (e) => this.warehouse?.setSpotIntensity(e.target.value));
    document.getElementById("chk-shadows")?.addEventListener("change", (e) => this.warehouse?.toggleShadows(e.target.checked));
    document.getElementById("chk-wireframe")?.addEventListener("change", (e) => this.warehouse?.toggleWireframe(e.target.checked));

    // DSA Studio
    document.getElementById("btn-refresh-dsa")?.addEventListener("click", () => this.fetchDsaState());
    document.getElementById("btn-dsa-undo")?.addEventListener("click", () => this.undoLastDispatch());
    document.getElementById("btn-dll-forward")?.addEventListener("click", () => { this.dllDirection = "forward"; this.renderDll(); });
    document.getElementById("btn-dll-backward")?.addEventListener("click", () => { this.dllDirection = "backward"; this.renderDll(); });
    document.getElementById("btn-run-search-compare")?.addEventListener("click", () => this.runSearchCompare());
    document.querySelectorAll(".btn-sort").forEach((btn) => btn.addEventListener("click", (e) => this.runSort(e.currentTarget.dataset.sort)));
    document.getElementById("btn-hash-lookup")?.addEventListener("click", () => this.runHashLookup());
    document.getElementById("btn-anim-play")?.addEventListener("click", () => this.playAlgorithmAnimation());
    document.getElementById("btn-anim-pause")?.addEventListener("click", () => this.pauseAlgorithmAnimation());
    document.getElementById("btn-anim-step")?.addEventListener("click", () => this.stepAlgorithmAnimation());
    document.getElementById("btn-anim-reset")?.addEventListener("click", () => this.resetAlgorithmAnimation());
    document.getElementById("anim-algo-select")?.addEventListener("change", () => this.resetAlgorithmAnimation());
    document.getElementById("btn-run-big-o")?.addEventListener("click", () => this.runBigOBenchmark());

    // COA & Java
    document.getElementById("btn-refresh-coa")?.addEventListener("click", () => this.fetchCoaState());
    document.getElementById("btn-pipeline-step")?.addEventListener("click", () => this.stepPipelineCycle());
    document.getElementById("btn-pipeline-reset")?.addEventListener("click", () => this.resetPipelineCycles());
    document.getElementById("chk-data-forwarding")?.addEventListener("change", () => this.renderPipelineTable());
    document.getElementById("btn-launch-swing-desktop")?.addEventListener("click", () => this.launchSwingDesktop());
    document.getElementById("btn-clear-logs")?.addEventListener("click", () => {
      const c = document.getElementById("java-log-console");
      if (c) c.innerHTML = "";
    });

    // Analytics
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
      if (this.selectedSensorId && this.warehouse) this.warehouse.highlightSensor(this.selectedSensorId);
    });

    // Settings, PWA, Sync & Admin User Creation
    document.getElementById("btn-save-api-url")?.addEventListener("click", () => this.saveBackendEndpoint());
    document.getElementById("btn-test-api-url")?.addEventListener("click", () => this.testBackendEndpoint());
    document.getElementById("btn-reset-api-url")?.addEventListener("click", () => {
      const inp = document.getElementById("settings-api-url");
      if (inp) inp.value = "";
      this.saveBackendEndpoint();
    });
    document.getElementById("btn-enable-notifications")?.addEventListener("click", () => this.enableNotifications());
    document.getElementById("btn-install-app")?.addEventListener("click", () => this.triggerPwaInstall());
    document.getElementById("btn-settings-install-pwa")?.addEventListener("click", () => this.triggerPwaInstall());
    document.getElementById("btn-sync-queue-pill")?.addEventListener("click", () => this.switchTab("settings"));
    document.getElementById("btn-banner-sync")?.addEventListener("click", () => this.syncOfflineQueue());
    document.getElementById("btn-settings-sync-now")?.addEventListener("click", () => this.syncOfflineQueue());
    document.getElementById("btn-settings-clear-cache")?.addEventListener("click", () => {
      this.offlineSync.clearSnapshot();
      this.offlineSync.clearQueue();
      this.renderSyncQueueStatus();
      this.showToast("Offline snapshot and sync queue cleared.", "info");
    });
    document.getElementById("form-create-user")?.addEventListener("submit", (e) => this.submitCreateUser(e));

    // Modals & Inspector Drawers
    document.querySelectorAll(".modal-close").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".modal-overlay").forEach((m) => {
          if (m.id !== "auth-gate-modal") m.style.display = "none";
        });
        const bDrawer = document.getElementById("batch-inspector-drawer");
        if (bDrawer) bDrawer.style.display = "none";
        const zDrawer = document.getElementById("zone-inspector-drawer");
        if (zDrawer) zDrawer.style.display = "none";
      });
    });

    document.getElementById("form-add-batch")?.addEventListener("submit", (e) => this.submitAddBatch(e));
    document.getElementById("form-edit-qty")?.addEventListener("submit", (e) => this.submitEditQuantityModal(e));
    document.getElementById("btn-confirm-delete-submit")?.addEventListener("click", () => this.submitDeleteModal());

    document.getElementById("btn-inspect-dispatch")?.addEventListener("click", () => {
      if (this.selectedBatch) this.dispatchSpecificBatch(this.selectedBatch.batchId);
    });
    document.getElementById("btn-inspect-focus")?.addEventListener("click", () => {
      if (this.selectedBatch && this.warehouse) this.warehouse.highlightBatch(this.selectedBatch.batchId);
    });
    document.getElementById("btn-inspect-edit-qty")?.addEventListener("click", () => {
      if (this.selectedBatch) this.editBatchQuantity(this.selectedBatch.batchId);
    });
    document.getElementById("btn-inspect-delete")?.addEventListener("click", () => {
      if (this.selectedBatch) this.deleteSpecificBatch(this.selectedBatch.batchId);
    });
  }

  toggleMobileDrawer(open) {
    const sidebar = document.getElementById("app-sidebar");
    const backdrop = document.getElementById("sidebar-backdrop");
    if (sidebar) sidebar.classList.toggle("open", open);
    if (backdrop) backdrop.classList.toggle("open", open);
  }

  switchTab(tabName) {
    if (!this.tabMeta[tabName]) return;
    this.activeTab = tabName;

    document.querySelectorAll("#sidebar-nav-list .nav-item").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    document.querySelectorAll("#mobile-bottom-nav .mobile-nav-btn[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    document.querySelectorAll(".workspace-view").forEach((v) => v.classList.toggle("active", v.id === `view-${tabName}`));

    const meta = this.tabMeta[tabName];
    const titleEl = document.getElementById("active-page-title");
    const subEl = document.getElementById("active-page-subtitle");
    if (titleEl) titleEl.textContent = meta.title;
    if (subEl) subEl.textContent = meta.sub;

    if (tabName === "overview") { this.fetchOverview(); }
    else if (tabName === "studio") { this.warehouse?.onWindowResize(); }
    else if (tabName === "monitoring") { this.fetchJavaLogs(); this.renderTemperatureMonitoringChart(); }
    else if (tabName === "inventory") { this.renderInventoryPage(); }
    else if (tabName === "zones") { this.renderZonesPage(); }
    else if (tabName === "analytics") { this.loadAnalytics(); }
    else if (tabName === "anomalies") { this.fetchAlerts(); this.runAnomalyScan(); }
    else if (tabName === "dispatch") { this.fetchDispatches(); this.fetchDsaState(); }
    else if (tabName === "reports") { this.loadReportsSummary(); this.switchSubTab(this.activeSubTab); }
    else if (tabName === "settings") { this.renderSyncQueueStatus(); this.renderUserChip(); }
  }

  switchSubTab(subId) {
    this.activeSubTab = subId;
    document.querySelectorAll(".subtab-btn").forEach((b) => b.classList.toggle("active", b.dataset.subtab === subId));
    document.querySelectorAll(".subview").forEach((v) => v.classList.toggle("active", v.id === `subview-${subId}`));

    if (subId === "rep-dsa") this.fetchDsaState();
    else if (subId === "rep-coa") this.fetchCoaState();
    else if (subId === "rep-java") this.renderJavaDashboard();
  }

  applyQualityPreference(pref) {
    const sel1 = document.getElementById("twin-quality-select");
    const sel2 = document.getElementById("settings-3d-quality");
    if (sel1) sel1.value = pref;
    if (sel2) sel2.value = pref;
    if (this.warehouse) {
      const effective = this.warehouse.setQualityProfile(pref);
      this.showToast(`3D Quality set to ${pref.toUpperCase()} (Active: ${effective.toUpperCase()})`, "info");
    }
  }

  // =========================================================================
  // REAL-TIME SSE & POLLING
  // =========================================================================

  closeEventStream() {
    if (this.sseReconnectTimer) {
      clearTimeout(this.sseReconnectTimer);
      this.sseReconnectTimer = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.sseConnected = false;
  }

  async initEventStream() {
    this.closeEventStream();
    if (!this.authToken && !this.currentUser) return;

    try {
      let streamUrl = this.platform.resolveUrl("/api/stream");
      if (this.authToken) {
        const ticketRes = await this.apiFetch("/api/auth/sse-ticket", { method: "POST" });
        if (ticketRes.ok && ticketRes.data?.ticket) {
          streamUrl += `?ticket=${encodeURIComponent(ticketRes.data.ticket)}`;
        } else {
          return;
        }
      }

      this.eventSource = new EventSource(streamUrl);
      this.eventSource.addEventListener("connected", () => {
        this.sseConnected = true;
        this.sseBackoffMs = 2000;
        this.updateConnectionBanner();
      });

      const parseSseJson = (raw) => {
        try {
          return JSON.parse(raw);
        } catch (_) {
          return null;
        }
      };

      this.eventSource.addEventListener("telemetry", (e) => {
        const data = parseSseJson(e.data);
        if (!data) return;
        if (data.zones) this.applyZonesData(data.zones, data.telemetrySource);
        if (data.batchCount !== undefined) this.updateBatchCountBadges(data.batchCount);
        if (data.stackDepth !== undefined) this.updateStackBadges(data.stackDepth);
        if (data.activeAlerts) this.renderAlertsList(data.activeAlerts);
      });

      this.eventSource.addEventListener("zone_update", (e) => {
        const zones = parseSseJson(e.data);
        if (Array.isArray(zones)) this.applyZonesData(zones);
      });

      this.eventSource.addEventListener("simulation_cycle", (e) => {
        const zones = parseSseJson(e.data);
        if (Array.isArray(zones)) this.applyZonesData(zones);
      });

      this.eventSource.addEventListener("hardware_reading", (e) => {
        const hw = parseSseJson(e.data);
        if (!hw) return;
        this.showToast(`Hardware Reading: ${hw.sensorId} (${hw.zoneName}) = ${hw.temperature}°C`, "info");
        this.fetchZones();
      });

      this.eventSource.addEventListener("thermal_breach", (e) => {
        const data = parseSseJson(e.data);
        if (!data) return;
        this.warehouse?.triggerThermalBreach(data.zoneName);
        this.showToast(data.alertMessage || `Thermal breach in ${data.zoneName}`, "error");
        this.platform.sendAlertNotification("ColdFlow Thermal Breach", data.alertMessage || `${data.zoneName} temperature alert`, `breach-${data.zoneName}`);
        this.fetchZones();
        this.fetchAlerts();
      });

      ["inventory_add", "inventory_update", "inventory_delete", "inventory_dispatch", "inventory_undo"].forEach((evtName) => {
        this.eventSource.addEventListener(evtName, () => {
          this.fetchInventory();
          this.fetchOverview();
          if (this.activeTab === "dispatch" || this.activeSubTab === "rep-dsa") {
            this.fetchDsaState();
            this.fetchDispatches();
          }
        });
      });

      this.eventSource.addEventListener("alert_update", (e) => {
        const payload = parseSseJson(e.data);
        if (!payload) return;
        this.alertsData = payload;
        this.offlineSync.saveSnapshotSection("alerts", payload);
        this.renderAllAlertsViews();
      });

      this.eventSource.onerror = () => {
        this.sseConnected = false;
        this.updateConnectionBanner();
        this.closeEventStream();
        if (this.isOnline && this.authToken) {
          const delay = this.sseBackoffMs;
          this.sseBackoffMs = Math.min(20000, this.sseBackoffMs * 2);
          this.sseReconnectTimer = setTimeout(() => this.initEventStream(), delay);
        }
      };
    } catch (_) {
      this.sseConnected = false;
      this.updateConnectionBanner();
    }
  }

  updateConnectionBanner() {
    const connDot = document.getElementById("conn-status-dot");
    const connLabel = document.getElementById("conn-status-label");
    const banner = document.getElementById("global-status-banner");
    const bannerText = document.getElementById("global-banner-text");
    const lastSync = this.offlineSync.getLastSyncedAt();
    const lastSyncStr = lastSync ? new Date(lastSync).toLocaleTimeString() : "--";
    const syncEl = document.getElementById("sidebar-last-sync");
    if (syncEl) syncEl.textContent = lastSyncStr;

    if (!this.isOnline) {
      if (connDot) connDot.className = "status-dot critical";
      if (connLabel) connLabel.textContent = "Offline (Cached)";
      if (banner) banner.style.display = "flex";
      if (bannerText) bannerText.textContent = `Offline mode — displaying last synced snapshot (${lastSyncStr}). Queued changes: ${this.offlineSync.getPendingCount()}.`;
    } else if (this.sseConnected) {
      if (connDot) connDot.className = "status-dot";
      if (connLabel) connLabel.textContent = "Live SSE";
      if (banner) banner.style.display = this.offlineSync.getPendingCount() > 0 || this.offlineSync.getConflictCount() > 0 ? "flex" : "none";
      if (bannerText && banner.style.display === "flex") {
        bannerText.textContent = `Pending offline actions: ${this.offlineSync.getPendingCount()} · Conflicts: ${this.offlineSync.getConflictCount()}`;
      }
    } else {
      if (connDot) connDot.className = "status-dot warning";
      if (connLabel) connLabel.textContent = "Polling";
      if (banner) banner.style.display = this.offlineSync.getPendingCount() > 0 || this.offlineSync.getConflictCount() > 0 ? "flex" : "none";
    }
  }

  async pollLiveState(manual = false) {
    if (!this.currentUser) return;
    await this.fetchHealth();
    await this.fetchZones();
    await this.fetchInventory();
    await this.fetchAlerts();

    if (this.activeTab === "overview") await this.fetchOverview();
    else if (this.activeTab === "monitoring") await this.fetchJavaLogs();
    else if (this.activeTab === "dispatch") await this.fetchDispatches();
    else if (this.activeTab === "reports" && this.activeSubTab === "rep-dsa") await this.fetchDsaState();
    else if (this.activeTab === "reports" && this.activeSubTab === "rep-coa") await this.fetchCoaState();
    else if (this.activeTab === "reports" && this.activeSubTab === "rep-java") this.renderJavaDashboard();

    if (manual) this.showToast("Synchronized with ColdFlow backend.", "info");
  }

  // =========================================================================
  // OFFLINE SNAPSHOT HYDRATION & QUEUE FLUSHING
  // =========================================================================

  hydrateFromOfflineSnapshot() {
    const snap = this.offlineSync.loadSnapshot();
    if (snap.overview) {
      this.overviewData = snap.overview;
      this.renderOverview(true);
    }
    if (Array.isArray(snap.zones) && snap.zones.length > 0) {
      this.applyZonesData(snap.zones, "OFFLINE_CACHED", true);
    }
    if (Array.isArray(snap.inventory)) {
      this.applyInventoryData(snap.inventory);
    }
    if (snap.alerts) {
      this.alertsData = snap.alerts;
      this.renderAllAlertsViews();
    }
    if (Array.isArray(snap.dispatches)) {
      this.dispatchesData = snap.dispatches;
      this.renderDispatchesTable("OFFLINE_CACHED");
    }
  }

  async syncOfflineQueue(silent = false) {
    if (!this.isOnline) return;
    const pendingBefore = this.offlineSync.getPendingCount();
    if (pendingBefore === 0) {
      this.renderSyncQueueStatus();
      return;
    }

    const result = await this.offlineSync.flush((path, opts) => this.apiFetch(path, opts));
    this.renderSyncQueueStatus();
    this.updateConnectionBanner();

    if (result.synced > 0) {
      await Promise.all([this.fetchInventory(), this.fetchOverview(), this.fetchAlerts()]);
      this.showToast(`Synced ${result.synced} offline action(s) to ColdFlow server.`, "success");
    }
    if (result.conflicts > 0) {
      this.showToast(`${result.conflicts} offline edit(s) had server conflicts! Review in Settings.`, "error");
    } else if (!silent && result.synced === 0 && pendingBefore > 0) {
      this.showToast("Could not flush offline queue yet.", "warn");
    }
  }

  renderSyncQueueStatus() {
    const pending = this.offlineSync.getPendingCount();
    const conflicts = this.offlineSync.getConflictCount();
    const total = pending + conflicts;
    const pill = document.getElementById("btn-sync-queue-pill");
    const label = document.getElementById("sync-queue-count-label");
    if (pill && label) {
      pill.style.display = total > 0 ? "inline-flex" : "none";
      label.textContent = conflicts > 0 ? `${conflicts} conflict · ${pending} queued` : `${pending} queued`;
    }

    const listEl = document.getElementById("settings-sync-queue-list");
    if (!listEl) return;
    const queue = this.offlineSync.getQueue();
    if (queue.length === 0) {
      listEl.innerHTML = `<div class="muted-xs" style="padding:10px;">No pending offline mutations. All devices synchronized.</div>`;
      return;
    }
    listEl.innerHTML = queue.map((q) => {
      const color = q.status === "CONFLICT" ? "var(--rose)" : (q.status === "FAILED" ? "var(--rose)" : "var(--amber)");
      return `
        <div class="mobile-batch-card" style="border-left:3px solid ${color};">
          <div class="row-between">
            <strong style="font-size:12px;">${this.escapeHtml(q.label)}</strong>
            <span class="status-pill" style="color:${color};">${q.status}</span>
          </div>
          <div class="muted-xs">${q.endpoint} · ${new Date(q.createdAt).toLocaleTimeString()}</div>
          ${q.errorMessage ? `<div style="font-size:11px; color:#fda4af;">${this.escapeHtml(q.errorMessage)}</div>` : ""}
          <div style="display:flex; gap:6px;">
            ${q.status !== "PENDING" ? `<button class="btn btn-secondary btn-xs" onclick="window.controller.retryQueuedMutation('${q.id}')">Retry</button>` : ""}
            <button class="btn btn-secondary btn-xs text-rose" onclick="window.controller.discardQueuedMutation('${q.id}')">Discard</button>
          </div>
        </div>
      `;
    }).join("");
  }

  retryQueuedMutation(id) {
    this.offlineSync.retryItem(id);
    this.renderSyncQueueStatus();
    this.syncOfflineQueue();
  }

  discardQueuedMutation(id) {
    this.offlineSync.discardItem(id);
    this.renderSyncQueueStatus();
    this.updateConnectionBanner();
  }

  // =========================================================================
  // CORE DATA FETCHERS (HEALTH, OVERVIEW, ZONES, INVENTORY)
  // =========================================================================

  async fetchHealth() {
    try {
      const res = await fetch(this.platform.resolveUrl("/api/health"));
      const data = await res.json();
      this.isOnline = true;
      const dot = document.getElementById("db-status-dot");
      const label = document.getElementById("db-status-label");
      if (dot && label) {
        dot.className = data.databaseConnected ? "status-dot" : "status-dot warning";
        label.textContent = data.databaseConnected ? "Supabase: Connected" : "Local Fallback";
      }
      const engineLabel = document.getElementById("cpp-engine-label");
      if (engineLabel && data.cppEngineMode) engineLabel.textContent = data.cppEngineMode;
      if (data.dispatchStackDepth !== undefined) this.updateStackBadges(data.dispatchStackDepth);
      if (data.batchCount !== undefined) this.updateBatchCountBadges(data.batchCount);
    } catch (_) {
      this.isOnline = false;
    }
    this.updateConnectionBanner();
  }

  async fetchOverview() {
    try {
      const res = await this.apiFetch("/api/overview");
      if (res.ok && res.data) {
        this.overviewData = res.data;
        this.offlineSync.saveSnapshotSection("overview", res.data);
        this.renderOverview(false);
      }
    } catch (_) {
      if (this.overviewData) this.renderOverview(true);
    }
  }

  renderOverview(isCached = false) {
    const ov = this.overviewData;
    if (!ov) return;

    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    set("ov-total-units", (ov.totalUnits ?? 0).toLocaleString());
    set("ov-total-batches", ov.totalBatches ?? 0);
    set("ov-zones-safe", `${ov.zonesSafeCount ?? 0} / ${ov.activeZones ?? 3}`);
    set("ov-compressors-active", `${ov.activeCompressorsCount ?? 0} compressors active`);
    set("ov-unread-alerts", ov.unreadAlertsCount ?? 0);
    set("ov-zone-alerts", ov.zonesAlertCount ?? 0);
    set("ov-low-stock", ov.lowStockCount ?? 0);
    set("ov-expiring-soon", ov.expiringSoonCount ?? 0);
    set("ov-expired-count", ov.expiredCount ?? 0);
    set("ov-dispatch-count", ov.recentDispatchesCount ?? ov.dispatchStackDepth ?? 0);
    set("ov-stack-depth", ov.dispatchStackDepth ?? 0);
    set("ov-sensor-records", ov.sensorTotalRecords ? ov.sensorTotalRecords.toLocaleString() : "N/A");
    set("ov-sensor-source", `${ov.sensorNodeCount ?? 0} nodes · ${ov.sensorDatasetSource || "UNKNOWN"}`);
    set("ov-energy-kwh", `${(ov.totalEnergyKwh ?? 0).toFixed(2)} kWh`);
    set("ov-energy-cost", `₹${(ov.totalEnergyCostInr ?? 0).toFixed(2)} @ ₹${(ov.powerRateInr ?? 8.5).toFixed(2)}/kWh`);
    set("ov-system-health", isCached ? "OFFLINE" : "ONLINE");
    set("ov-engine-summary", `${ov.cppEngineMode || "CPP"} · ${ov.databaseConnected ? "Supabase OK" : "In-Memory"}`);

    const prov = document.getElementById("overview-provenance-pill");
    if (prov) {
      const src = isCached ? "OFFLINE_CACHED" : (ov.telemetrySource || "DIGITAL_TWIN_SIMULATION");
      this.applyProvenancePill(prov, src);
    }

    const fefoBox = document.getElementById("ov-next-fefo-box");
    if (fefoBox) {
      const b = ov.nextFefoBatch;
      fefoBox.innerHTML = b
        ? `<strong>${this.escapeHtml(b.batchId)}</strong> · ${this.escapeHtml(b.productName)}<br>Qty: <strong>${b.quantity}</strong> · Zone: <strong>${this.escapeHtml(b.zoneName)}</strong> · Expiry: <strong class="text-amber">${this.escapeHtml(b.expiryDate)}</strong>`
        : "No eligible batches available in inventory.";
    }
  }

  applyProvenancePill(el, source) {
    if (!el) return;
    if (source === "HARDWARE_SENSOR") {
      el.className = "provenance-badge hardware";
      el.textContent = "LIVE HARDWARE IOT";
    } else if (source === "HISTORICAL_DATABASE") {
      el.className = "provenance-badge db";
      el.textContent = "HISTORICAL DATABASE";
    } else if (source === "LOCAL_CSV_PREPROCESSED") {
      el.className = "provenance-badge db";
      el.textContent = "LOCAL CSV DATASET";
    } else if (source === "SIMULATED_FALLBACK" || source === "OFFLINE_CACHED") {
      el.className = "provenance-badge fallback";
      el.textContent = source.replace(/_/g, " ");
    } else {
      el.className = "provenance-badge simulation";
      el.textContent = "TWIN SIMULATION";
    }
  }

  async fetchZones() {
    try {
      const res = await this.apiFetch("/api/zones");
      if (res.ok && Array.isArray(res.data)) {
        this.offlineSync.saveSnapshotSection("zones", res.data);
        this.applyZonesData(res.data, res.dataSource, false);
      }
    } catch (_) {}
  }

  applyZonesData(zones, sourceOverride = null, isCached = false) {
    this.zonesData = zones;
    this.renderZoneCards(sourceOverride, isCached);
    this.warehouse?.updateZoneTemperatures(this.zonesData);
    if (this.selectedZone) {
      const updated = this.zonesData.find((z) => z.zoneName === this.selectedZone.zoneName);
      if (updated) this.renderZoneInspector(updated);
    }
    if (this.activeTab === "zones") this.renderZonesPage();

    // Append real point to live monitoring chart (never fabricated)
    const fz = this.zonesData.find((z) => z.zoneName === "Freezer");
    const ch = this.zonesData.find((z) => z.zoneName === "Chiller");
    const am = this.zonesData.find((z) => z.zoneName === "Ambient");
    if (fz && ch && am && !isCached) {
      const last = this.tempHistory[this.tempHistory.length - 1];
      if (!last || last.freezer !== fz.currentTemperature || last.chiller !== ch.currentTemperature || last.ambient !== am.currentTemperature) {
        this.simCycleCounter++;
        this.tempHistory.push({
          cycle: this.simCycleCounter,
          freezer: fz.currentTemperature,
          chiller: ch.currentTemperature,
          ambient: am.currentTemperature
        });
        if (this.tempHistory.length > 20) this.tempHistory.shift();
      }
      this.renderTemperatureMonitoringChart();
      this.updateCoaControlRegisters(fz, ch, am);
    }
  }

  async fetchInventory() {
    try {
      const res = await this.apiFetch("/api/inventory");
      if (res.ok && Array.isArray(res.data)) {
        this.offlineSync.saveSnapshotSection("inventory", res.data);
        this.applyInventoryData(res.data);
      }
    } catch (_) {}
  }

  async syncInventoryFromServer() {
    if (!this.isOnline) {
      this.showToast("Cannot sync from server while offline.", "warn");
      return;
    }
    try {
      const res = await this.apiFetch("/api/inventory/sync", { method: "POST" });
      if (res.ok && Array.isArray(res.data?.batches)) {
        this.offlineSync.saveSnapshotSection("inventory", res.data.batches);
        this.applyInventoryData(res.data.batches);
        this.showToast(`Synchronized ${res.data.batches.length} batches (${res.data.storageMode})`, "success");
      }
    } catch (err) {
      this.showToast("Sync failed: " + (err.message || err), "error");
    }
  }

  applyInventoryData(batches) {
    this.inventoryData = batches;
    const sorted = [...this.inventoryData].sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate));
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    this.nextFefoBatch = sorted.find((b) => new Date(b.expiryDate) >= now && b.quantity > 0) || sorted[0] || null;

    this.renderInventoryList();
    this.renderInventoryPage();
    this.renderDispatchView();
    this.warehouse?.syncBatches(this.inventoryData, this.nextFefoBatch?.batchId);
    this.updateBatchCountBadges(this.inventoryData.length);
  }

  updateBatchCountBadges(count) {
    ["batch-count-badge", "nav-badge-batches", "inv-total-batches"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = count;
    });
  }

  updateStackBadges(depth) {
    this.dispatchStackDepth = depth;
    ["stack-depth-badge", "dsa-stack-depth", "disp-stack-depth", "ov-stack-depth"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = depth;
    });
  }

  // =========================================================================
  // RENDERERS: ZONE CARDS, MONITORING CHART, INVENTORY, ZONES, DISPATCH
  // =========================================================================

  renderZoneCards(sourceOverride = null, isCached = false) {
    const fz = this.zonesData.find((z) => z.zoneName === "Freezer");
    const ch = this.zonesData.find((z) => z.zoneName === "Chiller");
    const am = this.zonesData.find((z) => z.zoneName === "Ambient");

    const updateCard = (key, z, ovPrefix) => {
      if (!z) return;
      const tgt = document.getElementById(`telemetry-${key}-target`);
      const cur = document.getElementById(`telemetry-${key}-current`);
      const stat = document.getElementById(`telemetry-${key}-status`);
      if (tgt) tgt.textContent = `${z.targetTemperature.toFixed(1)} °C`;
      if (cur) cur.textContent = `${z.currentTemperature.toFixed(2)} °C`;
      if (stat) {
        stat.textContent = z.status;
        stat.className = z.status === "CRITICAL" ? "status-critical" : z.status === "WARNING" ? "status-warning" : "status-normal";
      }
      const capText = document.getElementById(`telemetry-${key}-cap-text`);
      const capBar = document.getElementById(`telemetry-${key}-cap-bar`);
      if (capText && capBar && z.usedUnits !== undefined) {
        const pct = Math.min(100, Math.max(0, z.occupancyPercent || 0));
        capText.textContent = `${z.usedUnits}/${z.maxCapacity} (${pct}%)`;
        capBar.style.width = `${pct}%`;
        capBar.style.background = pct >= 90 ? "#f43f5e" : (pct >= 75 ? "#f59e0b" : (key === "freezer" ? "#38bdf8" : key === "chiller" ? "#10b981" : "#f43f5e"));
      }

      // Overview mirrors
      const ovTgt = document.getElementById(`ov-${ovPrefix}-target`);
      const ovCur = document.getElementById(`ov-${ovPrefix}-temp`);
      const ovStat = document.getElementById(`ov-${ovPrefix}-status`);
      const ovCap = document.getElementById(`ov-${ovPrefix}-cap`);
      const ovSrc = document.getElementById(`ov-src-${key}`);
      if (ovTgt) ovTgt.textContent = `${z.targetTemperature.toFixed(1)} °C`;
      if (ovCur) ovCur.textContent = `${z.currentTemperature.toFixed(2)} °C`;
      if (ovStat) {
        ovStat.textContent = z.status;
        ovStat.className = z.status === "CRITICAL" ? "status-critical" : z.status === "WARNING" ? "status-warning" : "status-normal";
      }
      if (ovCap) ovCap.textContent = `${z.usedUnits ?? 0}/${z.maxCapacity ?? 1000}`;
      if (ovSrc) ovSrc.textContent = z.telemetrySource === "HARDWARE_SENSOR" ? "LIVE IOT" : (isCached ? "CACHED" : "SIM");
    };

    updateCard("freezer", fz, "fz");
    updateCard("chiller", ch, "ch");
    updateCard("ambient", am, "am");

    const overallSrc = isCached ? "OFFLINE_CACHED" : (sourceOverride || (this.zonesData.some((z) => z.telemetrySource === "HARDWARE_SENSOR") ? "HARDWARE_SENSOR" : "DIGITAL_TWIN_SIMULATION"));
    this.applyProvenancePill(document.getElementById("twin-source-badge"), overallSrc);
    this.applyProvenancePill(document.getElementById("mon-source-badge"), overallSrc);

    this.renderCoaEnergyCard();
  }

  renderZonesPage() {
    const grid = document.getElementById("zones-detail-grid");
    if (!grid) return;
    if (!this.zonesData || this.zonesData.length === 0) {
      grid.innerHTML = `<div class="card">No zone telemetry loaded yet.</div>`;
      return;
    }

    grid.innerHTML = this.zonesData.map((z) => {
      const color = z.zoneName === "Freezer" ? "var(--cyan)" : (z.zoneName === "Chiller" ? "var(--emerald)" : "var(--rose)");
      const badgeCls = z.telemetrySource === "HARDWARE_SENSOR" ? "hardware" : "simulation";
      const badgeLbl = z.telemetrySource === "HARDWARE_SENSOR" ? "HARDWARE IOT" : "TWIN SIM";
      return `
        <div class="card" style="border-top:3px solid ${color};">
          <div class="card-header">
            <strong style="font-size:16px; color:${color};">${z.zoneName} Zone</strong>
            <span class="provenance-badge ${badgeCls}">${badgeLbl}</span>
          </div>
          <div style="font-size:28px; font-weight:800; font-family:monospace; color:${color}; margin:4px 0;">
            ${z.currentTemperature.toFixed(2)} °C
          </div>
          <div class="kv-stack" style="margin:10px 0;">
            <div><span>Target Setpoint:</span><strong>${z.targetTemperature.toFixed(1)} °C</strong></div>
            <div><span>Safe Range:</span><strong>${z.minimumTemperature ?? "--"} to ${z.maximumTemperature ?? "--"} °C</strong></div>
            <div><span>Compressor:</span><strong>${z.compressorOn ? "ACTIVE (ON)" : "STANDBY (OFF)"}</strong></div>
            <div><span>Duty Cycle:</span><strong>${(z.compressorDutyCyclePercent ?? 0).toFixed(1)}%</strong></div>
            <div><span>Occupancy:</span><strong>${z.usedUnits ?? 0} / ${z.maxCapacity ?? 1000} (${z.occupancyPercent ?? 0}%)</strong></div>
            <div><span>Power Cost:</span><strong class="text-amber">₹${(z.energyCostInr ?? 0).toFixed(2)} (${(z.energyKwh ?? 0).toFixed(2)} kWh)</strong></div>
          </div>
          <div style="display:flex; gap:6px; margin-top:10px;">
            <input id="zone-tgt-input-${z.zoneName}" class="form-input" type="number" step="0.5" value="${z.targetTemperature.toFixed(1)}" style="flex:1;">
            <button class="btn btn-primary btn-sm" type="button" onclick="window.controller.updateZoneTarget('${z.zoneName}')">Set Target</button>
          </div>
          <div style="display:flex; gap:6px; margin-top:8px;">
            <button class="btn btn-secondary btn-sm" style="flex:1;" type="button" onclick="window.controller.switchTab('studio'); window.controller.openZoneInspector('${z.zoneName}')">Inspect 3D</button>
            <button class="btn btn-danger btn-sm" style="flex:1;" type="button" onclick="window.controller.simulateBreach('${z.zoneName}')">⚠️ Breach Drill</button>
          </div>
        </div>
      `;
    }).join("");
  }

  async updateZoneTarget(zoneName) {
    const inp = document.getElementById(`zone-tgt-input-${zoneName}`);
    const val = parseFloat(inp?.value || "0");
    if (!Number.isFinite(val)) {
      this.showToast("Enter a valid target temperature.", "warn");
      return;
    }
    try {
      const res = await this.apiFetch("/api/zones/target", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ zoneName, targetTemperature: val })
      });
      if (res.ok) {
        this.showToast(`${zoneName} setpoint updated to ${val.toFixed(1)}°C`, "success");
        await this.fetchZones();
      } else {
        this.showToast(res.data?.message || "Failed to update zone target.", "error");
      }
    } catch (err) {
      this.showToast("Network error updating target: " + err.message, "error");
    }
  }

  renderTemperatureMonitoringChart() {
    const svg = document.getElementById("live-temp-chart-svg");
    if (!svg) return;
    const W = 600, H = 180, padL = 42, padR = 16, padT = 16, padB = 26;
    const chartW = W - padL - padR, chartH = H - padT - padB;
    const minT = -26, maxT = 32, rangeT = maxT - minT;
    const getY = (t) => padT + ((maxT - Math.max(minT, Math.min(maxT, t))) / rangeT) * chartH;

    let html = "";
    [30, 20, 10, 0, -10, -20].forEach((tick) => {
      const y = getY(tick);
      html += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>`;
      html += `<text x="${padL - 6}" y="${y + 3.5}" fill="#64748b" font-size="9" text-anchor="end" font-family="monospace">${tick}°C</text>`;
    });

    const data = this.tempHistory;
    if (!data || data.length === 0) {
      html += `<text x="${W / 2}" y="${H / 2}" fill="#64748b" font-size="12" text-anchor="middle">Awaiting live zone telemetry updates...</text>`;
      svg.innerHTML = html;
      return;
    }

    const N = data.length;
    const getX = (idx) => padL + (N > 1 ? (idx / (N - 1)) * chartW : chartW / 2);

    data.forEach((pt, i) => {
      if (N <= 10 || i % 2 === 0 || i === N - 1) {
        html += `<text x="${getX(i)}" y="${H - 9}" fill="#64748b" font-size="9" text-anchor="middle" font-family="monospace">#${pt.cycle}</text>`;
      }
    });

    const drawSeries = (getter, color) => {
      const pts = data.map((pt, i) => `${getX(i)},${getY(getter(pt))}`).join(" ");
      let out = `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/>`;
      data.forEach((pt, i) => { out += `<circle cx="${getX(i)}" cy="${getY(getter(pt))}" r="2.8" fill="${color}"/>`; });
      return out;
    };

    html += drawSeries((pt) => pt.ambient, "#f43f5e");
    html += drawSeries((pt) => pt.chiller, "#10b981");
    html += drawSeries((pt) => pt.freezer, "#38bdf8");
    svg.innerHTML = html;
  }

  updateCoaControlRegisters(fz, ch, am) {
    const rFz = fz?.registers || {}, rCh = ch?.registers || {}, rAm = am?.registers || {};
    const fmt = (name, z, r) => `${name.padEnd(8, " ")} | R0: ${(r.R0_target ?? z.targetTemperature).toFixed(2).padStart(6, " ")} | R1: ${z.currentTemperature.toFixed(2).padStart(6, " ")} | R2: ${(r.R2_error ?? 0).toFixed(2)} | R3: ${r.R3_control ?? 0} | R4: ${(r.R4_energy ?? 0).toFixed(2)} kWh | Comp: ${z.compressorOn ? "ON" : "OFF"}`;
    const tFz = document.getElementById("term-line-freezer");
    const tCh = document.getElementById("term-line-chiller");
    const tAm = document.getElementById("term-line-ambient");
    if (tFz) tFz.textContent = fmt("FREEZER", fz, rFz);
    if (tCh) tCh.textContent = fmt("CHILLER", ch, rCh);
    if (tAm) tAm.textContent = fmt("AMBIENT", am, rAm);

    const setTbl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTbl("tbl-r0-freezer", (rFz.R0_target ?? -20).toFixed(2));
    setTbl("tbl-r0-chiller", (rCh.R0_target ?? 4).toFixed(2));
    setTbl("tbl-r0-ambient", (rAm.R0_target ?? 25).toFixed(2));
    setTbl("tbl-r1-freezer", fz.currentTemperature.toFixed(2));
    setTbl("tbl-r1-chiller", ch.currentTemperature.toFixed(2));
    setTbl("tbl-r1-ambient", am.currentTemperature.toFixed(2));
    setTbl("tbl-r2-freezer", (rFz.R2_error ?? 0).toFixed(2));
    setTbl("tbl-r2-chiller", (rCh.R2_error ?? 0).toFixed(2));
    setTbl("tbl-r2-ambient", (rAm.R2_error ?? 0).toFixed(2));
    setTbl("tbl-r3-freezer", fz.compressorOn ? "1 (ON)" : "0 (OFF)");
    setTbl("tbl-r3-chiller", ch.compressorOn ? "1 (ON)" : "0 (OFF)");
    setTbl("tbl-r3-ambient", am.compressorOn ? "1 (ON)" : "0 (OFF)");
    setTbl("tbl-r4-freezer", `${(rFz.R4_energy ?? 0).toFixed(2)} kWh`);
    setTbl("tbl-r4-chiller", `${(rCh.R4_energy ?? 0).toFixed(2)} kWh`);
    setTbl("tbl-r4-ambient", `${(rAm.R4_energy ?? 0).toFixed(2)} kWh`);
  }

  async submitHardwareIngest(e) {
    e.preventDefault();
    const sensorId = document.getElementById("hw-sensor-id")?.value || "SENSOR01";
    const zoneName = document.getElementById("hw-zone-name")?.value || "Freezer";
    const temperature = parseFloat(document.getElementById("hw-temp-input")?.value || "");
    const humidity = parseFloat(document.getElementById("hw-hum-input")?.value || "65");

    if (!Number.isFinite(temperature) || !Number.isFinite(humidity)) {
      this.showToast("Enter valid temperature and humidity values.", "warn");
      return;
    }
    try {
      const res = await this.apiFetch("/api/sensors/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sensorId, zoneName, temperature, humidity })
      });
      if (res.ok) {
        this.showToast(`Pushed live sensor reading (${sensorId}: ${temperature}°C) to ${zoneName}`, "success");
        await this.fetchZones();
      } else {
        this.showToast(res.data?.message || "Ingestion rejected.", "error");
      }
    } catch (err) {
      this.showToast("Failed to ingest hardware reading: " + err.message, "error");
    }
  }

  // =========================================================================
  // INVENTORY LEDGER, IN-APP EDIT/DELETE MODALS & OFFLINE MUTATIONS
  // =========================================================================

  renderInventoryList() {
    this.renderInventoryModalTable();
    const b = this.nextFefoBatch || this.inventoryData[0];
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    if (b) {
      set("inv-summary-batch", b.batchId);
      set("inv-summary-prod", b.productName);
      set("inv-summary-qty", b.quantity);
      set("inv-summary-exp", b.expiryDate);
      set("inv-summary-zone", b.zoneName);
    } else {
      set("inv-summary-batch", "--");
      set("inv-summary-prod", "Empty");
      set("inv-summary-qty", "0");
      set("inv-summary-exp", "--");
      set("inv-summary-zone", "--");
    }
  }

  getFilteredInventory(searchId, zoneId) {
    const search = (document.getElementById(searchId)?.value || "").trim().toLowerCase();
    const zoneFilter = document.getElementById(zoneId)?.value || "ALL";
    const sorted = [...(this.inventoryData || [])].sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate));
    return sorted.filter((b) => {
      const zoneOk = zoneFilter === "ALL" || (b.zoneName || "").toLowerCase() === zoneFilter.toLowerCase();
      const textOk = !search || (b.batchId || "").toLowerCase().includes(search) || (b.productName || "").toLowerCase().includes(search);
      return zoneOk && textOk;
    });
  }

  getExpiryBadgeHtml(expiryDateStr) {
    const exp = new Date(expiryDateStr);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Math.ceil((exp - today) / (1000 * 60 * 60 * 24));
    if (days < 0) return `<span class="status-pill text-rose">EXPIRED (${Math.abs(days)}d)</span>`;
    if (days <= 3) return `<span class="status-pill text-rose">CRITICAL (${days}d)</span>`;
    if (days <= 7) return `<span class="status-pill text-amber">SOON (${days}d)</span>`;
    return `<span class="status-pill text-emerald">OK (${days}d)</span>`;
  }

  renderInventoryPage() {
    const tbody = document.getElementById("inv-page-tbody");
    const mobileCards = document.getElementById("inv-mobile-cards");
    const summaryEl = document.getElementById("inv-page-summary");
    const filtered = this.getFilteredInventory("inv-page-search", "inv-page-zone");
    const totalUnits = filtered.reduce((sum, b) => sum + (b.quantity || 0), 0);
    if (summaryEl) summaryEl.textContent = `${filtered.length} batches · ${totalUnits} units`;

    if (tbody) {
      if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:24px; color:var(--muted);">No batches match current filter.</td></tr>`;
      } else {
        tbody.innerHTML = filtered.map((b, idx) => {
          const isFefo = this.nextFefoBatch && b.batchId === this.nextFefoBatch.batchId;
          const zColor = b.zoneName === "Freezer" ? "var(--cyan)" : (b.zoneName === "Chiller" ? "var(--emerald)" : "var(--rose)");
          const bid = this.escapeHtml(b.batchId);
          return `
            <tr>
              <td class="muted-xs">${idx + 1}</td>
              <td><strong>${bid}</strong> ${isFefo ? '<span class="role-badge" style="color:var(--amber);">FEFO</span>' : ""}</td>
              <td>${this.escapeHtml(b.productName)}</td>
              <td><strong style="color:${zColor};">${this.escapeHtml(b.zoneName)}</strong></td>
              <td><strong>${b.quantity}</strong></td>
              <td style="font-family:monospace;">${this.escapeHtml(b.expiryDate)}</td>
              <td>${this.getExpiryBadgeHtml(b.expiryDate)}</td>
              <td style="text-align:right; white-space:nowrap;">
                <button class="btn btn-secondary btn-xs" onclick="window.controller.switchTab('studio'); window.controller.inspectBatchById('${bid}')">3D</button>
                <button class="btn btn-amber btn-xs" onclick="window.controller.dispatchSpecificBatch('${bid}')">Dispatch</button>
                <button class="btn btn-secondary btn-xs" onclick="window.controller.editBatchQuantity('${bid}')">Edit</button>
                <button class="btn btn-secondary btn-xs text-rose" onclick="window.controller.deleteSpecificBatch('${bid}')">Del</button>
              </td>
            </tr>
          `;
        }).join("");
      }
    }

    if (mobileCards) {
      if (filtered.length === 0) {
        mobileCards.innerHTML = `<div class="muted-xs" style="padding:16px; text-align:center;">No batches match current filter.</div>`;
      } else {
        mobileCards.innerHTML = filtered.map((b) => {
          const bid = this.escapeHtml(b.batchId);
          const isFefo = this.nextFefoBatch && b.batchId === this.nextFefoBatch.batchId;
          return `
            <div class="mobile-batch-card">
              <div class="row-between">
                <strong>${bid} ${isFefo ? '<span class="role-badge" style="color:var(--amber);">FEFO</span>' : ""}</strong>
                ${this.getExpiryBadgeHtml(b.expiryDate)}
              </div>
              <div>${this.escapeHtml(b.productName)}</div>
              <div class="row-between muted-xs">
                <span>Zone: <strong>${this.escapeHtml(b.zoneName)}</strong></span>
                <span>Qty: <strong>${b.quantity}</strong></span>
                <span>Exp: ${this.escapeHtml(b.expiryDate)}</span>
              </div>
              <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:6px;">
                <button class="btn btn-secondary btn-xs" onclick="window.controller.switchTab('studio'); window.controller.inspectBatchById('${bid}')">3D</button>
                <button class="btn btn-amber btn-xs" onclick="window.controller.dispatchSpecificBatch('${bid}')">Dispatch</button>
                <button class="btn btn-secondary btn-xs" onclick="window.controller.editBatchQuantity('${bid}')">Edit</button>
                <button class="btn btn-danger btn-xs" onclick="window.controller.deleteSpecificBatch('${bid}')">Del</button>
              </div>
            </div>
          `;
        }).join("");
      }
    }
  }

  renderInventoryModalTable() {
    const tbody = document.getElementById("inventory-modal-tbody");
    const summaryEl = document.getElementById("inventory-modal-summary");
    if (!tbody) return;
    const filtered = this.getFilteredInventory("inventory-modal-search", "inventory-modal-zone");
    const totalUnits = filtered.reduce((acc, b) => acc + (b.quantity || 0), 0);
    if (summaryEl) summaryEl.textContent = `${filtered.length} batches · ${totalUnits} units`;
    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="padding:20px; text-align:center; color:var(--muted);">No matching batches found.</td></tr>`;
      return;
    }
    tbody.innerHTML = filtered.map((b, idx) => {
      const bid = this.escapeHtml(b.batchId);
      const isNextFefo = this.nextFefoBatch && b.batchId === this.nextFefoBatch.batchId;
      return `
        <tr>
          <td class="muted-xs">${idx + 1}</td>
          <td><strong>${bid}</strong> ${isNextFefo ? '<span class="role-badge" style="color:var(--amber);">FEFO</span>' : ""}</td>
          <td>${this.escapeHtml(b.productName)}</td>
          <td>${this.escapeHtml(b.zoneName)}</td>
          <td><strong>${b.quantity}</strong></td>
          <td style="font-family:monospace;">${this.escapeHtml(b.expiryDate)}</td>
          <td style="text-align:right; white-space:nowrap;">
            <button class="btn btn-secondary btn-xs" onclick="document.getElementById('modal-inventory-list').style.display='none'; window.controller.switchTab('studio'); window.controller.inspectBatchById('${bid}')">Locate</button>
            <button class="btn btn-amber btn-xs" onclick="window.controller.dispatchSpecificBatch('${bid}')">Dispatch</button>
            <button class="btn btn-secondary btn-xs" onclick="window.controller.editBatchQuantity('${bid}')">Edit</button>
            <button class="btn btn-secondary btn-xs text-rose" onclick="window.controller.deleteSpecificBatch('${bid}')">Del</button>
          </td>
        </tr>
      `;
    }).join("");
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
    const zoneName = rawZone.includes("Freezer") ? "Freezer" : (rawZone.includes("Ambient") ? "Ambient" : "Chiller");
    const capEl = document.getElementById("inbound-zone-capacity-info");
    const slotEl = document.getElementById("inbound-next-slot-info");
    const zData = (this.zonesData || []).find((z) => z.zoneName === zoneName);
    if (capEl) {
      if (zData && zData.maxCapacity !== undefined) {
        const rem = zData.remainingUnits ?? Math.max(0, zData.maxCapacity - (zData.usedUnits || 0));
        capEl.textContent = `${rem} / ${zData.maxCapacity} units free (${zData.occupancyPercent || 0}% full)`;
        capEl.style.color = rem <= 50 ? "var(--rose)" : "var(--emerald)";
      } else capEl.textContent = "1000 units max";
    }
    if (slotEl && this.warehouse?.getNextOpenSlotLabel) {
      slotEl.textContent = this.warehouse.getNextOpenSlotLabel(zoneName, this.inventoryData);
    }
  }

  async submitAddBatch(e) {
    if (e?.preventDefault) e.preventDefault();
    const batchId = document.getElementById("input-batch-id")?.value?.trim() || "";
    const productName = document.getElementById("input-product-name")?.value?.trim() || "";
    const quantity = parseInt(document.getElementById("input-quantity")?.value || "0", 10);
    const expiryDate = document.getElementById("input-expiry-date")?.value?.trim() || "";
    const rawZone = document.getElementById("select-zone-name")?.value || "Chiller";
    const zoneName = rawZone.includes("Freezer") ? "Freezer" : (rawZone.includes("Ambient") ? "Ambient" : "Chiller");

    if (!batchId || !productName || isNaN(quantity) || quantity <= 0 || !expiryDate) {
      this.showToast("Please complete all batch fields with valid values.", "warn");
      return;
    }

    const payload = { batchId, productName, quantity, expiryDate, zoneName };
    if (!this.isOnline) {
      this.offlineSync.enqueue("ADD_BATCH", `Add Batch ${batchId} (${quantity}u)`, "/api/inventory", payload);
      this.renderSyncQueueStatus();
      this.updateConnectionBanner();
      document.getElementById("modal-add-batch").style.display = "none";
      document.getElementById("form-add-batch")?.reset();
      this.showToast(`Offline: Batch ${batchId} queued for sync.`, "warn");
      return;
    }

    try {
      const res = await this.apiFetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok && res.data?.success) {
        document.getElementById("modal-add-batch").style.display = "none";
        document.getElementById("form-add-batch")?.reset();
        await this.fetchInventory();
        await this.fetchOverview();
        this.warehouse?.highlightBatch(batchId);
        this.showToast(`Batch ${batchId} added to ${zoneName}`, "success");
      } else {
        this.showToast(res.data?.message || `Failed (${res.status})`, "error");
      }
    } catch (_) {
      this.offlineSync.enqueue("ADD_BATCH", `Add Batch ${batchId} (${quantity}u)`, "/api/inventory", payload);
      this.renderSyncQueueStatus();
      document.getElementById("modal-add-batch").style.display = "none";
      this.showToast(`Connection lost: Batch ${batchId} queued for sync.`, "warn");
    }
  }

  editBatchQuantity(batchId) {
    const batch = this.inventoryData.find((b) => b.batchId === batchId);
    if (!batch) return;
    document.getElementById("edit-qty-batch-id").value = batch.batchId;
    document.getElementById("edit-qty-expected").value = batch.quantity;
    document.getElementById("edit-qty-value").value = batch.quantity;
    document.getElementById("edit-qty-desc").textContent = `Batch ${batch.batchId} (${batch.productName} · ${batch.zoneName}) — Current: ${batch.quantity} units`;
    document.getElementById("modal-edit-qty").style.display = "flex";
  }

  async submitEditQuantityModal(e) {
    e.preventDefault();
    const batchId = document.getElementById("edit-qty-batch-id").value;
    const expectedQuantity = parseInt(document.getElementById("edit-qty-expected").value, 10);
    const quantity = parseInt(document.getElementById("edit-qty-value").value, 10);
    if (isNaN(quantity) || quantity < 0) {
      this.showToast("Quantity must be 0 or greater.", "warn");
      return;
    }

    const payload = { batchId, quantity, expectedQuantity };
    if (!this.isOnline) {
      this.offlineSync.enqueue("UPDATE_QUANTITY", `Update ${batchId} -> ${quantity}u`, "/api/inventory/update", payload);
      this.renderSyncQueueStatus();
      this.updateConnectionBanner();
      document.getElementById("modal-edit-qty").style.display = "none";
      this.showToast(`Offline: Quantity update for ${batchId} queued with conflict guard.`, "warn");
      return;
    }

    try {
      const res = await this.apiFetch("/api/inventory/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok && res.data?.success) {
        document.getElementById("modal-edit-qty").style.display = "none";
        await this.fetchInventory();
        await this.fetchOverview();
        this.showToast(`Updated Batch ${batchId} quantity to ${quantity}`, "success");
      } else if (res.status === 409) {
        this.showToast(res.data?.message || "Conflict: batch was updated by another client.", "error");
        await this.fetchInventory();
      } else {
        this.showToast(res.data?.message || "Update failed.", "error");
      }
    } catch (_) {
      this.offlineSync.enqueue("UPDATE_QUANTITY", `Update ${batchId} -> ${quantity}u`, "/api/inventory/update", payload);
      this.renderSyncQueueStatus();
      document.getElementById("modal-edit-qty").style.display = "none";
      this.showToast(`Connection lost: Update for ${batchId} queued.`, "warn");
    }
  }

  deleteSpecificBatch(batchId) {
    const batch = this.inventoryData.find((b) => b.batchId === batchId);
    document.getElementById("confirm-delete-batch-id").value = batchId;
    document.getElementById("confirm-delete-desc").textContent =
      `Permanently delete Batch ${batchId}${batch ? ` (${batch.productName}, ${batch.quantity} units)` : ""} from the warehouse database?`;
    document.getElementById("modal-confirm-delete").style.display = "flex";
  }

  async submitDeleteModal() {
    const batchId = document.getElementById("confirm-delete-batch-id").value;
    if (!batchId) return;
    if (!this.isOnline) {
      this.showToast("Permanent deletion requires live server connectivity to avoid conflicts.", "warn");
      return;
    }
    try {
      const res = await this.apiFetch("/api/inventory/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId })
      });
      document.getElementById("modal-confirm-delete").style.display = "none";
      if (res.ok && res.data?.success) {
        const drawer = document.getElementById("batch-inspector-drawer");
        if (drawer) drawer.style.display = "none";
        await this.fetchInventory();
        await this.fetchOverview();
        this.showToast(`Deleted Batch ${batchId}`, "success");
      } else {
        this.showToast(res.data?.message || "Delete failed.", "error");
      }
    } catch (err) {
      this.showToast("Error deleting batch: " + err.message, "error");
    }
  }

  async dispatchFefoBatch() {
    if (!this.nextFefoBatch && this.inventoryData.length === 0) {
      this.showToast("No eligible batches available to dispatch.", "warn");
      return;
    }
    if (!this.isOnline) {
      this.offlineSync.enqueue("DISPATCH_FEFO", "Dispatch Next FEFO Batch", "/api/inventory/dispatch", {});
      this.renderSyncQueueStatus();
      this.updateConnectionBanner();
      this.showToast("Offline: FEFO dispatch queued for sync.", "warn");
      return;
    }
    try {
      const res = await this.apiFetch("/api/inventory/dispatch", { method: "POST" });
      if (res.ok && res.data?.success && res.data?.batchId) {
        this.updateStackBadges(res.data.stackDepth ?? (this.dispatchStackDepth + 1));
        this.showToast(`Dispatched FEFO Batch ${res.data.batchId}`, "success");
        const onDone = () => { this.fetchInventory(); this.fetchOverview(); this.fetchDispatches(); };
        if (this.warehouse && this.activeTab === "studio") this.warehouse.animateDispatchWithAGV(res.data.batchId, onDone);
        else onDone();
      } else {
        this.showToast(res.data?.message || "No eligible batch available.", "warn");
      }
    } catch (err) {
      this.showToast("Dispatch error: " + (err.message || err), "error");
    }
  }

  async dispatchSpecificBatch(batchId) {
    if (!batchId) return;
    if (!this.isOnline) {
      this.offlineSync.enqueue("DISPATCH_FEFO", `Dispatch ${batchId}`, "/api/inventory/dispatch", { batchId });
      this.renderSyncQueueStatus();
      this.showToast(`Offline: Dispatch of ${batchId} queued.`, "warn");
      return;
    }
    try {
      const res = await this.apiFetch("/api/inventory/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId })
      });
      if (res.ok && res.data?.success) {
        this.updateStackBadges(res.data.stackDepth ?? (this.dispatchStackDepth + 1));
        const drawer = document.getElementById("batch-inspector-drawer");
        if (drawer) drawer.style.display = "none";
        this.showToast(`Dispatched Batch ${batchId}`, "success");
        const onDone = () => { this.fetchInventory(); this.fetchOverview(); this.fetchDispatches(); };
        if (this.warehouse && this.activeTab === "studio") this.warehouse.animateDispatchWithAGV(batchId, onDone);
        else onDone();
      } else {
        this.showToast(res.data?.message || "Failed to dispatch.", "error");
      }
    } catch (err) {
      this.showToast("Dispatch error: " + (err.message || err), "error");
    }
  }

  async undoLastDispatch() {
    if (this.dispatchStackDepth <= 0) {
      this.showToast("Undo unavailable: Dispatch stack is empty.", "warn");
      return;
    }
    try {
      const res = await this.apiFetch("/api/dsa/undo-dispatch", { method: "POST" });
      if (res.ok && res.data?.success) {
        this.updateStackBadges(res.data.stackDepth ?? Math.max(0, this.dispatchStackDepth - 1));
        await Promise.all([this.fetchInventory(), this.fetchOverview(), this.fetchDispatches(), this.fetchDsaState()]);
        if (res.data.restoredBatch) {
          this.warehouse?.highlightBatch(res.data.restoredBatch.batchId);
          this.showToast(`Restored Batch ${res.data.restoredBatch.batchId}`, "success");
        }
      } else {
        this.showToast(res.data?.message || "Undo failed.", "warn");
      }
    } catch (err) {
      this.showToast("Undo error: " + (err.message || err), "error");
    }
  }

  async fetchDispatches() {
    try {
      const res = await this.apiFetch("/api/dispatches");
      if (res.ok && res.data) {
        this.dispatchesData = res.data.dispatches || [];
        this.offlineSync.saveSnapshotSection("dispatches", this.dispatchesData);
        if (res.data.stackDepth !== undefined) this.updateStackBadges(res.data.stackDepth);
        this.renderDispatchesTable(res.data.dataSource);
      }
    } catch (_) {}
  }

  renderDispatchView() {
    const nextEl = document.getElementById("disp-next-card");
    if (nextEl) {
      const b = this.nextFefoBatch;
      nextEl.innerHTML = b
        ? `<strong>${this.escapeHtml(b.batchId)}</strong> · ${this.escapeHtml(b.productName)}<br>Qty: <strong>${b.quantity}</strong> · Zone: <strong>${this.escapeHtml(b.zoneName)}</strong> · Expiry: <strong class="text-amber">${this.escapeHtml(b.expiryDate)}</strong>`
        : "No eligible unexpired batches ready for dispatch.";
    }
  }

  renderDispatchesTable(dataSource = "IN_MEMORY_STACK") {
    this.renderDispatchView();
    const srcPill = document.getElementById("disp-history-source");
    if (srcPill) {
      srcPill.className = dataSource === "SUPABASE_POSTGRESQL" ? "provenance-badge db" : "provenance-badge simulation";
      srcPill.textContent = dataSource.replace(/_/g, " ");
    }
    const tbody = document.getElementById("disp-history-tbody");
    if (!tbody) return;
    if (!this.dispatchesData || this.dispatchesData.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:18px; color:var(--muted);">No dispatches recorded yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = this.dispatchesData.map((d) => `
      <tr>
        <td><strong>${this.escapeHtml(d.batchId)}</strong></td>
        <td>${this.escapeHtml(d.productName)}</td>
        <td>${d.quantity}</td>
        <td>${this.escapeHtml(d.zoneName)}</td>
        <td>${this.escapeHtml(d.expiryDate || "--")}</td>
        <td>${this.escapeHtml(d.dispatchedBy || "operator")}</td>
        <td style="font-family:monospace;">${this.escapeHtml(d.dispatchedAt || "--")}</td>
        <td>${d.undone ? '<span class="status-pill text-amber">UNDONE</span>' : '<span class="status-pill text-emerald">DISPATCHED</span>'}</td>
      </tr>
    `).join("");
  }

  // =========================================================================
  // 3D INSPECTORS & CAMERA
  // =========================================================================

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
    this.warehouse?.highlightBatch(batchId);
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
    const srcEl = document.getElementById("zone-inspect-source");
    if (srcEl) srcEl.textContent = zone.telemetrySource || "DIGITAL_TWIN_SIMULATION";

    if (zone.registers) {
      document.getElementById("reg-r0").textContent = zone.registers.R0_target.toFixed(1);
      document.getElementById("reg-r1").textContent = zone.registers.R1_current.toFixed(2);
      document.getElementById("reg-r2").textContent = zone.registers.R2_error.toFixed(2);
      document.getElementById("reg-r3").textContent = `0x${zone.registers.R3_control.toString(16).toUpperCase()}`;
      document.getElementById("reg-r4").textContent = zone.registers.R4_energy.toFixed(3);
    }
    document.getElementById("zone-inspect-cost").textContent = `₹${(zone.energyCostInr ?? 0).toFixed(2)}`;
    document.getElementById("zone-inspect-duty").textContent = `${(zone.compressorDutyCyclePercent ?? 0).toFixed(1)}%`;
    document.getElementById("zone-inspect-savings").textContent = `₹${(zone.hysteresisSavingsInr ?? 0).toFixed(2)}`;
  }

  handle3DSelection(userData) {
    if (userData.type === "batchPallet") this.inspectBatchById(userData.batchId);
    else if (userData.type === "sensor") { this.selectedSensorId = userData.sensorId; this.switchTab("analytics"); }
    else if (userData.type === "indicatorBulb") this.openZoneInspector(userData.zone);
  }

  switchCameraPreset(preset) {
    if (!this.warehouse) return;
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

  updateCameraBtnActive(viewName) {
    document.querySelectorAll(".camera-btn[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === viewName));
  }

  toggleMinimapClipping() {
    if (!this.warehouse) return;
    this.warehouse.clippingEnabled = !this.warehouse.clippingEnabled;
    const badge = document.getElementById("minimap-outcode-badge");
    if (badge) {
      badge.textContent = this.warehouse.clippingEnabled ? "Clip: ACTIVE" : "Clip: OFF";
      badge.style.color = this.warehouse.clippingEnabled ? "var(--emerald)" : "var(--rose)";
    }
  }

  async simulateBreach(zoneName) {
    try {
      this.warehouse?.triggerThermalBreach(zoneName);
      const res = await this.apiFetch("/api/simulation/breach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ zoneName })
      });
      if (res.ok) {
        await Promise.all([this.fetchZones(), this.fetchAlerts(), this.fetchOverview()]);
      }
    } catch (_) {}
  }

  async triggerSimulationCycle() {
    try {
      const res = await this.apiFetch("/api/simulation/cycle", { method: "POST" });
      if (res.ok && Array.isArray(res.data)) {
        this.applyZonesData(res.data, res.dataSource);
        if (this.activeTab === "monitoring") this.fetchJavaLogs();
      }
    } catch (_) {}
  }

  // =========================================================================
  // ALERTS, ANOMALIES, ANALYTICS & REPORTS
  // =========================================================================

  toggleAlertCenter() {
    const drawer = document.getElementById("alert-center-drawer");
    if (!drawer) return;
    const isHidden = drawer.style.display === "none" || drawer.style.display === "";
    drawer.style.display = isHidden ? "flex" : "none";
    if (isHidden) this.fetchAlerts();
  }

  async fetchAlerts() {
    try {
      const res = await this.apiFetch("/api/alerts");
      if (res.ok && res.data) {
        this.alertsData = res.data;
        this.offlineSync.saveSnapshotSection("alerts", res.data);
        this.renderAllAlertsViews();
        // Trigger push/local notification for newly appearing CRITICAL alerts
        (res.data.alerts || []).forEach((a) => {
          if (a.status === "ACTIVE" && a.severity === "CRITICAL" && !this.lastAlertIdsNotified.has(a.id)) {
            this.lastAlertIdsNotified.add(a.id);
            this.platform.sendAlertNotification(`ColdFlow ${a.severity}: ${a.type}`, a.message, a.id);
          }
        });
      }
    } catch (_) {}
  }

  renderAllAlertsViews() {
    const data = this.alertsData || { alerts: [], unreadCount: 0 };
    const unread = data.unreadCount || 0;
    const badge = document.getElementById("alert-unread-badge");
    const navBadge = document.getElementById("nav-badge-alerts");
    const drawerCount = document.getElementById("alert-drawer-count");
    const anomCount = document.getElementById("anom-alert-count");
    if (badge) { badge.textContent = unread; badge.style.display = unread > 0 ? "inline-block" : "none"; }
    if (navBadge) { navBadge.textContent = unread; navBadge.style.display = unread > 0 ? "inline-block" : "none"; }
    if (drawerCount) drawerCount.textContent = `${unread} unread`;
    if (anomCount) anomCount.textContent = `${unread} active`;

    const buildCards = (alerts) => {
      if (!alerts || alerts.length === 0) {
        return `<div style="padding:16px; text-align:center; font-size:12px; color:var(--emerald);">All warehouse zones and batches are nominal.</div>`;
      }
      return alerts.map((a) => {
        const sevColor = a.severity === "CRITICAL" ? "var(--rose)" : (a.severity === "WARNING" ? "var(--amber)" : "var(--cyan)");
        const isResolved = a.status === "RESOLVED";
        const isAck = a.status === "ACKNOWLEDGED";
        return `
          <div style="opacity:${isResolved ? 0.55 : 1}; background:rgba(0,0,0,0.32); border:1px solid var(--line); border-left:3px solid ${sevColor}; border-radius:6px; padding:9px 10px; font-size:12px;">
            <div class="row-between" style="margin-bottom:4px;">
              <span style="font-weight:700; color:${sevColor}; font-size:11px;">${this.escapeHtml(a.severity)} · ${this.escapeHtml(a.type)}</span>
              <span class="muted-xs" style="font-family:monospace;">${this.escapeHtml(a.timestamp || "")}</span>
            </div>
            <div style="color:#e2e8f0; margin-bottom:6px;">${this.escapeHtml(a.message)}</div>
            <div class="row-between" style="flex-wrap:wrap;">
              <span class="muted-xs">Zone: <strong>${this.escapeHtml(a.zoneName || "--")}</strong>${a.batchId ? ` · Batch: <strong>${this.escapeHtml(a.batchId)}</strong>` : ""} · <em>${this.escapeHtml(a.status)}</em></span>
              <div style="display:flex; gap:4px;">
                <button class="btn btn-secondary btn-xs" onclick="window.controller.locateAlertIn3D('${this.escapeHtml(a.zoneName || "")}', '${this.escapeHtml(a.batchId || "")}')">3D</button>
                ${!isAck && !isResolved ? `<button class="btn btn-secondary btn-xs text-amber" onclick="window.controller.acknowledgeAlert('${this.escapeHtml(a.id)}')">Ack</button>` : ""}
                ${!isResolved ? `<button class="btn btn-secondary btn-xs text-emerald" onclick="window.controller.resolveAlert('${this.escapeHtml(a.id)}')">Resolve</button>` : ""}
              </div>
            </div>
          </div>
        `;
      }).join("");
    };

    const html = buildCards(data.alerts);
    const drawerList = document.getElementById("alert-center-list");
    const pageList = document.getElementById("anom-alerts-list");
    const ovPreview = document.getElementById("ov-alerts-preview");
    if (drawerList) drawerList.innerHTML = html;
    if (pageList) pageList.innerHTML = html;
    if (ovPreview) ovPreview.innerHTML = buildCards((data.alerts || []).slice(0, 4));
  }

  async acknowledgeAlert(id, all = false) {
    const payload = all ? { all: true } : { id };
    if (!this.isOnline) {
      this.offlineSync.enqueue("ACK_ALERT", all ? "Acknowledge All Alerts" : `Ack ${id}`, "/api/alerts/acknowledge", payload);
      this.renderSyncQueueStatus();
      this.showToast("Offline: Alert acknowledgement queued.", "warn");
      return;
    }
    try {
      const res = await this.apiFetch("/api/alerts/acknowledge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (res.ok && res.data) {
        this.alertsData = res.data;
        this.renderAllAlertsViews();
        this.showToast(all ? "All active alerts acknowledged" : "Alert acknowledged", "info");
      }
    } catch (err) {
      this.showToast("Ack failed: " + err.message, "error");
    }
  }

  async resolveAlert(id) {
    if (!this.isOnline) {
      this.offlineSync.enqueue("RESOLVE_ALERT", `Resolve ${id}`, "/api/alerts/resolve", { id });
      this.renderSyncQueueStatus();
      this.showToast("Offline: Alert resolution queued.", "warn");
      return;
    }
    try {
      const res = await this.apiFetch("/api/alerts/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id })
      });
      if (res.ok && res.data) {
        this.alertsData = res.data;
        this.renderAllAlertsViews();
        this.showToast("Alert marked resolved", "success");
      }
    } catch (err) {
      this.showToast("Resolve failed: " + err.message, "error");
    }
  }

  locateAlertIn3D(zoneName, batchId) {
    const drawer = document.getElementById("alert-center-drawer");
    if (drawer) drawer.style.display = "none";
    this.switchTab("studio");
    if (batchId) this.inspectBatchById(batchId);
    else if (zoneName) this.openZoneInspector(zoneName);
  }

  populateSensorDropdowns() {
    ["analytics-sensor-select", "analytics-sensor-select-2", "anom-sensor-select"].forEach((id) => {
      const sel = document.getElementById(id);
      if (!sel) return;
      const isOverlay = id === "analytics-sensor-select-2";
      if (sel.options.length <= (isOverlay ? 1 : 0)) {
        for (let i = 1; i <= 9; i++) {
          const sid = `SENSOR0${i}`;
          const opt = document.createElement("option");
          opt.value = sid;
          opt.textContent = `${sid} (${i <= 3 ? "Freezer" : i <= 6 ? "Chiller" : "Ambient"})`;
          sel.appendChild(opt);
        }
        sel.value = isOverlay ? (this.secondarySensorId || "none") : this.selectedSensorId;
      }
    });
  }

  async loadAnalytics() {
    this.populateSensorDropdowns();
    try {
      const res = await this.apiFetch(`/api/sensors/downsampled?sensorId=${encodeURIComponent(this.selectedSensorId)}&maxPoints=500`);
      const primaryPoints = Array.isArray(res.data) ? res.data : [];
      this.applyProvenancePill(document.getElementById("analytics-source-pill"), res.dataSource || "HISTORICAL_DATABASE");

      let secondaryPoints = null;
      if (this.secondarySensorId && this.secondarySensorId !== "none" && this.secondarySensorId !== this.selectedSensorId) {
        const res2 = await this.apiFetch(`/api/sensors/downsampled?sensorId=${encodeURIComponent(this.secondarySensorId)}&maxPoints=500`);
        secondaryPoints = Array.isArray(res2.data) ? res2.data : null;
      }

      const fres = await this.apiFetch(`/api/sensors/forecast?sensorId=${encodeURIComponent(this.selectedSensorId)}`);
      const forecastData = fres.ok ? fres.data : null;
      if (forecastData) {
        document.getElementById("forecast-slope").textContent = `${forecastData.slopeBeta1 > 0 ? "+" : ""}${forecastData.slopeBeta1.toFixed(3)} °C/hr`;
        document.getElementById("forecast-r2").textContent = forecastData.rSquared.toFixed(3);
        const breachEl = document.getElementById("forecast-breach-time");
        breachEl.textContent = forecastData.stepsToBreach >= 0 ? `${forecastData.stepsToBreach} hrs` : forecastData.breachRisk;
        const riskBadge = document.getElementById("forecast-risk-badge");
        riskBadge.textContent = "Risk: " + forecastData.breachRisk;
        riskBadge.style.color = forecastData.breachRisk === "HIGH" || forecastData.breachRisk === "CRITICAL" ? "var(--rose)" : forecastData.breachRisk === "MEDIUM" ? "var(--amber)" : "var(--emerald)";
      }

      this.renderAnalyticsChart(primaryPoints, secondaryPoints, forecastData);

      const sres = await this.apiFetch("/api/sensors/summary");
      const summaries = Array.isArray(sres.data) ? sres.data : [];
      const cur = summaries.find((s) => s.sensorId === this.selectedSensorId);
      if (cur) {
        document.getElementById("stat-total-records").textContent = cur.totalRecords?.toLocaleString() || "0";
        document.getElementById("stat-dataset-range").textContent = `${cur.startTime || ""} -> ${cur.endTime || ""}`;
        document.getElementById("stat-avg-temp").textContent = `${cur.avgTemperature !== null ? cur.avgTemperature.toFixed(1) : "--"} °C`;
        document.getElementById("stat-avg-hum").textContent = `${cur.avgHumidity !== null ? cur.avgHumidity.toFixed(1) : "--"} %`;
      }

      const ares = await this.apiFetch(`/api/sensors/anomalies?sensorId=${encodeURIComponent(this.selectedSensorId)}`);
      const anomalies = Array.isArray(ares.data) ? ares.data : [];
      document.getElementById("stat-anomaly-count").textContent = anomalies.length;
    } catch (err) {
      console.warn("Analytics error:", err);
    }
  }

  async runAnomalyScan() {
    this.populateSensorDropdowns();
    const sensorId = document.getElementById("anom-sensor-select")?.value || this.selectedSensorId;
    const zScore = parseFloat(document.getElementById("anom-zscore-input")?.value || "2.5");
    try {
      const ares = await this.apiFetch(`/api/sensors/anomalies?sensorId=${encodeURIComponent(sensorId)}&zScore=${encodeURIComponent(zScore)}`);
      this.applyProvenancePill(document.getElementById("anom-sensor-source"), ares.dataSource || "HISTORICAL_DATABASE");
      this.renderAnalyticsAnomalies(Array.isArray(ares.data) ? ares.data : []);
    } catch (_) {}
  }

  renderAnalyticsChart(points, secondaryPoints, forecast) {
    const svg = document.getElementById("analytics-chart-svg");
    if (!svg || !points || points.length === 0) return;
    const w = 900, h = 240, padding = 45;
    const allTemps = points.map((p) => p.temperature).filter((t) => t !== null && !isNaN(t));
    if (secondaryPoints) secondaryPoints.forEach((p) => { if (p.temperature !== null && !isNaN(p.temperature)) allTemps.push(p.temperature); });
    if (allTemps.length === 0) return;

    const minT = Math.min(...allTemps) - 2, maxT = Math.max(...allTemps) + 2;
    const getX = (i, total) => padding + (i / Math.max(1, total - 1)) * (w - 2 * padding);
    const getY = (t) => h - padding - ((t - minT) / Math.max(1, maxT - minT)) * (h - 2 * padding);

    let gridHtml = "";
    for (let i = 0; i <= 4; i++) {
      const tempVal = minT + (i / 4) * (maxT - minT);
      const y = getY(tempVal);
      gridHtml += `<line x1="${padding}" y1="${y}" x2="${w - padding}" y2="${y}" stroke="rgba(255,255,255,0.08)"/>`;
      gridHtml += `<text x="5" y="${y + 4}" fill="#94a3b8" font-size="10">${tempVal.toFixed(1)}°C</text>`;
    }

    const buildPath = (pts) => pts.reduce((acc, p, i) => p.temperature === null ? acc : acc + (acc === "" ? `M ${getX(i, pts.length)} ${getY(p.temperature)}` : ` L ${getX(i, pts.length)} ${getY(p.temperature)}`), "");
    const pathD = buildPath(points);
    const secPathD = secondaryPoints ? buildPath(secondaryPoints) : "";

    let trendlineHtml = "";
    if (forecast && forecast.slopeBeta1 !== undefined) {
      trendlineHtml = `<line x1="${getX(0, points.length)}" y1="${getY(forecast.interceptBeta0)}" x2="${getX(points.length - 1, points.length)}" y2="${getY(forecast.interceptBeta0 + forecast.slopeBeta1 * points.length)}" stroke="#c084fc" stroke-width="2" stroke-dasharray="6,4"/>`;
    }

    svg.innerHTML = `${gridHtml}${trendlineHtml}<path d="${pathD}" fill="none" stroke="#06b6d4" stroke-width="2.5"/>${secPathD ? `<path d="${secPathD}" fill="none" stroke="#f59e0b" stroke-width="2.5"/>` : ""}<line id="crosshair-x" x1="0" y1="${padding}" x2="0" y2="${h - padding}" stroke="#94a3b8" stroke-dasharray="3,3" style="display:none;"/>`;

    const tooltip = document.getElementById("chart-tooltip");
    const crosshair = svg.querySelector("#crosshair-x");
    const updateHover = (clientX, clientY) => {
      const rect = svg.getBoundingClientRect();
      const relX = ((clientX - rect.left) / rect.width) * w;
      if (relX >= padding && relX <= w - padding) {
        const frac = (relX - padding) / (w - 2 * padding);
        const idx = Math.min(points.length - 1, Math.max(0, Math.round(frac * (points.length - 1))));
        const p = points[idx];
        if (p && tooltip) {
          if (crosshair) { crosshair.setAttribute("x1", relX); crosshair.setAttribute("x2", relX); crosshair.style.display = "block"; }
          tooltip.style.display = "block";
          tooltip.style.left = `${Math.min(rect.width - 170, Math.max(8, clientX - rect.left + 12))}px`;
          tooltip.style.top = `${Math.max(8, clientY - rect.top - 35)}px`;
          let html = `<strong>${this.selectedSensorId}</strong>: ${p.temperature !== null ? p.temperature.toFixed(2) : "--"}°C (${p.humidity !== null ? p.humidity.toFixed(0) : "--"}% RH)<br><span style="color:#64748b;font-size:10px;">${p.timestamp || ""}</span>`;
          if (secondaryPoints && secondaryPoints[idx]) {
            html += `<br><strong style="color:var(--amber);">${this.secondarySensorId}</strong>: ${secondaryPoints[idx].temperature !== null ? secondaryPoints[idx].temperature.toFixed(2) : "--"}°C`;
          }
          tooltip.innerHTML = html;
        }
      }
    };
    svg.onmousemove = (e) => updateHover(e.clientX, e.clientY);
    svg.ontouchmove = (e) => { if (e.touches[0]) updateHover(e.touches[0].clientX, e.touches[0].clientY); };
    svg.onmouseleave = () => { if (tooltip) tooltip.style.display = "none"; if (crosshair) crosshair.style.display = "none"; };

    const badge = document.getElementById("analytics-perf-badge");
    if (badge) badge.textContent = `Primary: ${points.length} pts ${secondaryPoints ? `| Overlay: ${secondaryPoints.length} pts` : ""} | Drift Trendline`;
  }

  renderAnalyticsAnomalies(anomalies) {
    const list = document.getElementById("analytics-anomalies-list");
    if (!list) return;
    if (!anomalies || anomalies.length === 0) {
      list.innerHTML = `<div class="muted-xs" style="color:var(--emerald); padding:8px;">No statistical anomalies detected in current slice.</div>`;
      return;
    }
    list.innerHTML = anomalies.slice(0, 80).map((a) => `
      <div class="row-between" style="padding:7px 4px; border-bottom:1px solid rgba(255,255,255,0.06); font-size:11px;">
        <div>
          <strong class="text-rose">[${this.escapeHtml(a.severity)}]</strong> ${this.escapeHtml(a.reason)}
          <div class="muted-xs">${this.escapeHtml(a.reading?.timestamp || "")}</div>
        </div>
        <strong class="text-amber" style="font-family:monospace;">${a.value !== null ? a.value.toFixed(1) : "NULL"}</strong>
      </div>
    `).join("");
  }

  async loadReportsSummary() {
    try {
      const res = await this.apiFetch("/api/reports/summary");
      if (!res.ok || !res.data) return;
      const r = res.data;
      const expEl = document.getElementById("rep-expiry-breakdown");
      if (expEl && r.expiryBreakdown) {
        const eb = r.expiryBreakdown;
        expEl.innerHTML = `
          <div class="row-between"><span>Expired Batches</span><strong class="text-rose">${eb.expired}</strong></div>
          <div class="row-between"><span>Critical (&le; 3 days)</span><strong class="text-amber">${eb.criticalWithin3Days}</strong></div>
          <div class="row-between"><span>Warning (&le; 7 days)</span><strong class="text-cyan">${eb.warningWithin7Days}</strong></div>
          <div class="row-between"><span>Healthy (&gt; 7 days)</span><strong class="text-emerald">${eb.healthy}</strong></div>
        `;
      }
      const zuEl = document.getElementById("rep-zone-units");
      if (zuEl && r.unitsByZone) {
        zuEl.innerHTML = Object.entries(r.unitsByZone).map(([z, u]) =>
          `<div class="row-between"><span>${this.escapeHtml(z)} Chamber</span><strong>${u} units</strong></div>`
        ).join("");
      }
    } catch (_) {}
  }

  async downloadExport(format) {
    try {
      let url = this.platform.resolveUrl(`/api/export/audit?format=${format}`);
      if (this.authToken) {
        const tRes = await this.apiFetch("/api/auth/sse-ticket", { method: "POST" });
        if (tRes.ok && tRes.data?.ticket) {
          url += `&ticket=${encodeURIComponent(tRes.data.ticket)}`;
        }
      }
      window.open(url, "_blank");
    } catch (err) {
      this.showToast("Export failed: " + err.message, "error");
    }
  }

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
      const barW = 64, gap = 34, startX = 46;
      let bars = `<line x1="25" y1="98" x2="340" y2="98" stroke="#1e293b" stroke-width="1"/>`;
      this.zonesData.forEach((z, idx) => {
        const kwh = z.energyKwh ?? (z.registers ? z.registers.R4_energy : 0);
        const bh = Math.max(4, (kwh / maxKwh) * 72);
        const x = startX + idx * (barW + gap);
        const y = 98 - bh;
        const c = colors[z.zoneName] || "#38bdf8";
        bars += `<rect x="${x}" y="${y}" width="${barW}" height="${bh}" rx="4" fill="${c}" fill-opacity="0.82"/><text x="${x + barW / 2}" y="${y - 4}" text-anchor="middle" fill="#e2e8f0" font-size="10" font-family="monospace">${kwh.toFixed(2)} kWh</text><text x="${x + barW / 2}" y="114" text-anchor="middle" fill="#94a3b8" font-size="10">${z.zoneName}</text>`;
      });
      svg.innerHTML = bars;
    }
  }

  // =========================================================================
  // PRESERVED DSA, COA & JAVA OOP STUDIOS
  // =========================================================================

  async fetchDsaState() {
    try {
      const res = await this.apiFetch("/api/dsa/state");
      if (!res.ok || !res.data) return;
      const dsa = res.data;

      const cb = dsa.co1_circular_buffer;
      if (cb) {
        const avgEl = document.getElementById("dsa-moving-avg");
        if (avgEl) avgEl.textContent = `${cb.movingAverage.toFixed(2)} °C`;
        const grid = document.getElementById("dsa-circular-buffer-grid");
        if (grid) {
          grid.innerHTML = "";
          for (let i = 0; i < 10; i++) {
            const r = cb.readings && cb.readings[i];
            const cell = document.createElement("div");
            cell.className = "stat-dark-box";
            cell.style.textAlign = "center";
            cell.innerHTML = r
              ? `<div class="muted-xs">[Slot ${i}]</div><strong class="text-cyan">${r.temperature.toFixed(1)}°C</strong><div class="muted-xs">${r.humidity.toFixed(0)}%</div>`
              : `<div class="muted-xs">[Slot ${i}]</div><span class="muted-xs">EMPTY</span>`;
            grid.appendChild(cell);
          }
        }
      }

      this.dsaCo2Data = dsa.co2_linked_lists;
      this.renderDll();
      this.renderSll();
      this.renderCll();

      const sq = dsa.co3_stack_queues;
      if (sq) {
        this.updateStackBadges(sq.dispatchStackDepth || 0);
        const stackList = document.getElementById("dsa-stack-items");
        const dispPreview = document.getElementById("disp-stack-preview");
        const stackHtml = (sq.dispatchStackHistory && sq.dispatchStackHistory.length > 0)
          ? sq.dispatchStackHistory.map((rec, idx) => `<div style="padding:3px 0; border-bottom:1px solid rgba(255,255,255,0.06);">[${idx + 1}] <strong>${this.escapeHtml(rec.batch.batchId)}</strong> (${this.escapeHtml(rec.batch.productName)}) - ${rec.batch.quantity}u</div>`).join("")
          : "Dispatch stack is empty.";
        if (stackList) stackList.innerHTML = stackHtml;
        if (dispPreview) dispPreview.innerHTML = stackHtml;
        if (sq.alertQueue) this.renderAlertsList(sq.alertQueue);
      }

      const ht = dsa.co5_hash_table;
      if (ht) {
        const lf = document.getElementById("hash-load-factor");
        if (lf) lf.textContent = ht.loadFactor.toFixed(3);
        const bucketsEl = document.getElementById("hash-buckets-container");
        if (bucketsEl && ht.bucketLayout) {
          bucketsEl.innerHTML = "";
          ht.bucketLayout.forEach((b) => {
            const cell = document.createElement("div");
            cell.className = `bucket-cell ${b.itemCount > 1 ? "has-collision" : ""}`;
            cell.innerHTML = b.itemCount === 0
              ? `B[${b.bucketIndex}]: <span class="muted-xs">null</span>`
              : `B[${b.bucketIndex}]: ` + b.entries.map((e) => `<strong class="text-cyan">${this.escapeHtml(e.batchId)}</strong>`).join(" -> ");
            bucketsEl.appendChild(cell);
          });
        }
      }
    } catch (_) {}
  }

  renderAlertsList(alerts) {
    const container = document.getElementById("dsa-alert-items");
    if (!container) return;
    if (!alerts || alerts.length === 0) {
      container.textContent = "All stock and temperatures normal.";
      return;
    }
    container.innerHTML = alerts.map((a) => `<div style="padding:3px 0; border-bottom:1px solid rgba(255,255,255,0.06); color:${a.includes("CRITICAL") || a.includes("breach") ? "var(--rose)" : "var(--amber)"};">${this.escapeHtml(a)}</div>`).join("");
  }

  renderSll() {
    const el = document.getElementById("dsa-sll-display");
    if (!el || !this.dsaCo2Data?.singlyLinkedList_BatchLedger) return;
    el.textContent = "HEAD -> " + this.dsaCo2Data.singlyLinkedList_BatchLedger.map((i) => `[${i.batchId}: ${i.productName}]`).join(" -> ") + " -> NULL";
  }

  renderDll() {
    const el = document.getElementById("dsa-dll-display");
    if (!el || !this.dsaCo2Data?.doublyLinkedList_InventoryFlow) return;
    const items = [...this.dsaCo2Data.doublyLinkedList_InventoryFlow];
    if (this.dllDirection === "backward") items.reverse();
    el.textContent = (this.dllDirection === "forward" ? "HEAD ⇄ " : "TAIL ⇄ ") + items.map((i) => `[${i.batchId}]`).join(" ⇄ ") + " ⇄ NULL";
  }

  renderCll() {
    const el = document.getElementById("dsa-cll-display");
    if (!el || !this.dsaCo2Data?.circularLinkedList_ZoneMonitor) return;
    el.textContent = "LOOP: " + this.dsaCo2Data.circularLinkedList_ZoneMonitor.map((i) => `[${i.zone}: ${i.temp.toFixed(1)}°C]`).join(" ↻ ") + " ↻ (Freezer)";
  }

  async runSearchCompare() {
    const query = document.getElementById("input-dsa-search-query")?.value.trim() || "CF001";
    const resLin = await this.apiFetch(`/api/dsa/search?query=${encodeURIComponent(query)}&type=linear`);
    const resBin = await this.apiFetch(`/api/dsa/search?query=${encodeURIComponent(query)}&type=binary`);
    if (resLin.ok && resLin.data) {
      document.getElementById("linear-search-steps").textContent = resLin.data.steps ?? "--";
      document.getElementById("linear-search-time").textContent = (resLin.data.elapsedNanoseconds ?? 0).toLocaleString();
    }
    if (resBin.ok && resBin.data) {
      document.getElementById("binary-search-steps").textContent = resBin.data.steps ?? "--";
      document.getElementById("binary-search-time").textContent = (resBin.data.elapsedNanoseconds ?? 0).toLocaleString();
    }
    const matchEl = document.getElementById("dsa-search-match-result");
    const rec = resBin.data?.record || resLin.data?.record;
    if (matchEl) {
      matchEl.innerHTML = rec
        ? `<span class="text-emerald">Matched:</span> <strong>${this.escapeHtml(rec.batchId)}</strong> · ${this.escapeHtml(rec.productName)} (${rec.quantity}u)`
        : `<span class="text-rose">No batch found matching '${this.escapeHtml(query)}'.</span>`;
    }
  }

  async runSort(key) {
    const res = await this.apiFetch(`/api/dsa/sort?key=${encodeURIComponent(key)}`);
    if (res.ok && res.data) {
      const el = document.getElementById("hash-lookup-result");
      if (el) el.innerHTML = `<span class="text-emerald">✓ Sorted ${res.data.sortedCount} records by <strong>${key}</strong> in ${(res.data.elapsedNanoseconds || 0).toLocaleString()} ns</span>`;
    }
    await this.fetchInventory();
  }

  async runHashLookup() {
    const key = document.getElementById("input-hash-key")?.value.trim() || "CF001";
    const res = await this.apiFetch(`/api/dsa/hash-lookup?key=${encodeURIComponent(key)}`);
    const resultEl = document.getElementById("hash-lookup-result");
    if (resultEl && res.data) {
      resultEl.innerHTML = res.data.found && res.data.entry
        ? `<span class="text-emerald">Found in Bucket [${res.data.computedBucket}]:</span> <strong>${this.escapeHtml(res.data.entry.batchId)}</strong> (${this.escapeHtml(res.data.entry.productName)}, ${res.data.entry.quantity}u)`
        : `<span class="text-rose">Key '${this.escapeHtml(key)}' hashed to Bucket [${res.data.computedBucket}] — not found.</span>`;
    }
  }

  initDsaAnimator() {
    this.animState = {
      algo: "binarySearch", playing: false, timer: null, step: 0,
      data: [10, 22, 35, 42, 58, 64, 71, 85, 93, 108], target: 42, low: 0, high: 9, mid: 4, found: false,
      heapData: [12, 25, 30, 48, 52, 65, 80], heapIdx: -1, heapStep: 0, hashBucket: 0, hashStep: 0
    };
    this.renderAnimatorStage();
  }

  stepAlgorithmAnimation() {
    const algo = document.getElementById("anim-algo-select")?.value || "binarySearch";
    this.animState.algo = algo;
    if (algo === "binarySearch") this.stepBinarySearch();
    else if (algo === "heapSift") this.stepHeapSift();
    else this.stepHashChain();
  }

  stepBinarySearch() {
    const s = this.animState, statusEl = document.getElementById("animator-status-text");
    if (s.found) { if (statusEl) statusEl.textContent = `Found ${s.target} at index ${s.mid} in ${s.step} steps.`; this.pauseAlgorithmAnimation(); return; }
    if (s.low > s.high) { if (statusEl) statusEl.textContent = `${s.target} not found.`; this.pauseAlgorithmAnimation(); return; }
    s.step++;
    s.mid = Math.floor((s.low + s.high) / 2);
    const midVal = s.data[s.mid];
    if (midVal === s.target) { s.found = true; if (statusEl) statusEl.textContent = `Step ${s.step}: A[${s.mid}] = ${midVal} MATCHES!`; }
    else if (midVal < s.target) { if (statusEl) statusEl.textContent = `Step ${s.step}: A[${s.mid}]=${midVal} < ${s.target} -> low=${s.mid + 1}`; s.low = s.mid + 1; }
    else { if (statusEl) statusEl.textContent = `Step ${s.step}: A[${s.mid}]=${midVal} > ${s.target} -> high=${s.mid - 1}`; s.high = s.mid - 1; }
    this.renderAnimatorStage();
  }

  stepHeapSift() {
    const s = this.animState, statusEl = document.getElementById("animator-status-text");
    if (s.heapStep === 0) {
      s.heapData.push(8); s.heapIdx = s.heapData.length - 1; s.heapStep = 1;
      if (statusEl) statusEl.textContent = `Step 1: Appended key 8 at index ${s.heapIdx}.`;
    } else {
      const pIdx = Math.floor((s.heapIdx - 1) / 2);
      if (s.heapIdx > 0 && s.heapData[s.heapIdx] < s.heapData[pIdx]) {
        [s.heapData[pIdx], s.heapData[s.heapIdx]] = [s.heapData[s.heapIdx], s.heapData[pIdx]];
        if (statusEl) statusEl.textContent = `Step ${s.heapStep + 1}: Swapped to index ${pIdx}.`;
        s.heapIdx = pIdx; s.heapStep++;
      } else {
        if (statusEl) statusEl.textContent = `Min-Heap property restored at index ${s.heapIdx}.`;
        this.pauseAlgorithmAnimation();
      }
    }
    this.renderAnimatorStage();
  }

  stepHashChain() {
    const s = this.animState, statusEl = document.getElementById("animator-status-text");
    const targetKey = document.getElementById("anim-target-input")?.value?.trim() || "CF042";
    if (s.hashStep === 0) {
      let hash = 0;
      for (let i = 0; i < targetKey.length; i++) hash = (hash * 31 + targetKey.charCodeAt(i)) & 0x7fffffff;
      s.hashBucket = hash % 16; s.hashStep = 1;
      if (statusEl) statusEl.textContent = `Step 1: Hash("${targetKey}") = ${hash} -> Bucket [${s.hashBucket}].`;
    } else {
      s.hashStep = 2;
      if (statusEl) statusEl.textContent = `Step 2: Direct O(1) lookup at Bucket [${s.hashBucket}].`;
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
        if (s.found && idx === s.mid) cell.classList.add("match");
        else if (idx === s.mid) cell.classList.add("mid");
        else if (idx === s.low) cell.classList.add("low");
        else if (idx === s.high) cell.classList.add("high");
        if ((idx < s.low || idx > s.high) && !(s.found && idx === s.mid)) cell.classList.add("eliminated");
        cell.innerHTML = `<span>${val}</span><span class="muted-xs">[${idx}]</span>`;
        stage.appendChild(cell);
      });
    } else if (s.algo === "heapSift") {
      s.heapData.forEach((val, idx) => {
        const cell = document.createElement("div");
        cell.className = "anim-node" + (idx === s.heapIdx ? " mid" : "");
        cell.innerHTML = `<span>${val}</span><span class="muted-xs">${idx === 0 ? "Root" : `N${idx}`}</span>`;
        stage.appendChild(cell);
      });
    } else {
      for (let b = 0; b < 16; b++) {
        const cell = document.createElement("div");
        cell.className = "anim-node" + (s.hashStep >= 1 && b === s.hashBucket ? " match" : "");
        cell.innerHTML = `<span>B${b}</span>`;
        stage.appendChild(cell);
      }
    }
  }

  playAlgorithmAnimation() {
    if (this.animState.playing) return;
    this.animState.playing = true;
    this.animState.timer = setInterval(() => this.stepAlgorithmAnimation(), 750);
  }
  pauseAlgorithmAnimation() {
    this.animState.playing = false;
    if (this.animState.timer) { clearInterval(this.animState.timer); this.animState.timer = null; }
  }
  resetAlgorithmAnimation() {
    this.pauseAlgorithmAnimation();
    const algo = document.getElementById("anim-algo-select")?.value || "binarySearch";
    const targetVal = parseInt(document.getElementById("anim-target-input")?.value, 10) || 42;
    this.animState = {
      algo, playing: false, timer: null, step: 0,
      data: [10, 22, 35, 42, 58, 64, 71, 85, 93, 108], target: targetVal, low: 0, high: 9, mid: 4, found: false,
      heapData: [12, 25, 30, 48, 52, 65, 80], heapIdx: -1, heapStep: 0, hashBucket: 0, hashStep: 0
    };
    const st = document.getElementById("animator-status-text");
    if (st) st.textContent = `Reset. Ready to animate ${algo}.`;
    this.renderAnimatorStage();
  }

  async runBigOBenchmark() {
    const btn = document.getElementById("btn-run-big-o");
    if (btn) btn.textContent = "Running...";
    try {
      const res = await this.apiFetch("/api/dsa/benchmark");
      if (res.ok && res.data?.linearSearchNs) {
        const d = res.data;
        document.getElementById("bench-lin-10k").textContent = d.linearSearchNs[2].toFixed(1);
        document.getElementById("bench-bin-10k").textContent = d.binarySearchNs[2].toFixed(1);
        document.getElementById("bench-hash-10k").textContent = d.hashLookupNs[2].toFixed(1);
        const svg = document.getElementById("benchmark-chart-svg");
        if (svg) {
          const w = 500, h = 150, pad = 35;
          const maxVal = Math.max(...d.linearSearchNs, 100);
          const xs = [pad + 30, w / 2, w - pad - 20];
          const getY = (val) => h - pad - (val / maxVal) * (h - pad * 2);
          const pts = (arr) => xs.map((x, i) => `${x},${getY(arr[i])}`).join(" ");
          svg.innerHTML = `
            <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#334155"/>
            <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="#334155"/>
            <text x="${xs[0]}" y="${h - 15}" fill="#64748b" font-size="10" text-anchor="middle">N=100</text>
            <text x="${xs[1]}" y="${h - 15}" fill="#64748b" font-size="10" text-anchor="middle">N=1,000</text>
            <text x="${xs[2]}" y="${h - 15}" fill="#64748b" font-size="10" text-anchor="middle">N=10,000</text>
            <polyline points="${pts(d.linearSearchNs)}" fill="none" stroke="#f43f5e" stroke-width="2.5"/>
            <polyline points="${pts(d.binarySearchNs)}" fill="none" stroke="#06b6d4" stroke-width="2.5"/>
            <polyline points="${pts(d.hashLookupNs)}" fill="none" stroke="#10b981" stroke-width="2.5"/>
          `;
        }
      }
    } finally {
      if (btn) btn.textContent = "⚡ Run 10K";
    }
  }

  async fetchCoaState() {
    const res = await this.apiFetch("/api/coa/state");
    if (!res.ok || !res.data) return;
    const coa = res.data;
    const regs = coa.coa_64bit_registers;
    if (regs) {
      document.getElementById("coa-reg-eax").textContent = regs.RAX_targetTemp;
      document.getElementById("coa-reg-ebx").textContent = regs.RBX_currentTemp;
      document.getElementById("coa-reg-ecx").textContent = regs.RCX_error;
      document.getElementById("coa-reg-edx").textContent = regs.RDX_coolingStatus;
      document.getElementById("coa-reg-esi").textContent = regs.RSI_trend;
      if (regs.RFLAGS) {
        document.getElementById("coa-flag-zf").textContent = regs.RFLAGS.ZF;
        document.getElementById("coa-flag-sf").textContent = regs.RFLAGS.SF;
        document.getElementById("coa-flag-cf").textContent = regs.RFLAGS.CF;
        document.getElementById("coa-flag-of").textContent = regs.RFLAGS.OF;
      }
    }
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
        stepsEl.innerHTML = alu.shiftAddMultiplicationSteps.map((s) => `<div>${this.escapeHtml(s)}</div>`).join("");
      }
    }
    const pipe = coa.coa_pipeline_simulation;
    if (pipe) {
      const hwDiv = document.getElementById("hardwired-signals-table");
      if (hwDiv && pipe.hardwiredControlSignals) {
        hwDiv.innerHTML = Object.entries(pipe.hardwiredControlSignals).map(([op, s]) =>
          `<div><strong>${op}</strong>: RegW=${s.RegWrite} ALUSrc=${s.ALUSrc} ALUOp=${s.ALUOp} Br=${s.Branch}</div>`).join("");
      }
      const msDiv = document.getElementById("microprogrammed-signals-table");
      if (msDiv && pipe.microprogrammedControlSignals) {
        msDiv.innerHTML = Object.entries(pipe.microprogrammedControlSignals).map(([op, s]) =>
          `<div><strong>${op}</strong>: CAR=${s.CAR} ${s.microWord} -> ${s.nextAddr}</div>`).join("");
      }
    }
  }

  initPipelineStepper() { this.pipelineCycle = 1; this.renderPipelineTable(); }
  stepPipelineCycle() { this.pipelineCycle++; this.renderPipelineTable(); }
  resetPipelineCycles() { this.pipelineCycle = 1; this.renderPipelineTable(); }
  renderPipelineTable() {
    const tbody = document.getElementById("pipeline-tbody");
    if (!tbody) return;
    tbody.innerHTML = "";
    const forwarding = document.getElementById("chk-data-forwarding")?.checked ?? true;
    let totalStalls = 0;
    const maxCycles = Math.max(6, this.pipelineCycle);
    for (let c = 1; c <= maxCycles; c++) {
      let ifI = "--", idI = "--", exI = "--", memI = "--", wbI = "--", action = "Normal";
      if (forwarding) {
        if (c === 1) ifI = "I1: MOV RCX, RBX";
        else if (c === 2) { ifI = "I2: SUB RCX, RAX"; idI = "I1: MOV"; }
        else if (c === 3) { ifI = "I3: CMP RCX, 20"; idI = "I2: SUB"; exI = "I1: MOV"; action = "EX->EX Bypass"; }
        else if (c === 4) { ifI = "I4: JG COOL_ON"; idI = "I3: CMP"; exI = "I2: SUB"; memI = "I1: MOV"; action = "EX->EX Bypass"; }
        else if (c === 5) { ifI = "I5: MOV RDX, 0"; idI = "I4: JG"; exI = "I3: CMP"; memI = "I2: SUB"; wbI = "I1: MOV"; }
        else if (c === 6) { idI = "I5: MOV"; exI = "I4: JG"; memI = "I3: CMP"; wbI = "I2: SUB"; }
      } else {
        if (c === 1) ifI = "I1: MOV RCX, RBX";
        else if (c === 2) { ifI = "I2: SUB RCX, RAX"; idI = "I1: MOV"; }
        else if (c === 3) { idI = "STALL"; exI = "NOP"; memI = "I1: MOV"; action = "RAW Hazard Stall 1"; totalStalls++; }
        else if (c === 4) { idI = "STALL"; exI = "NOP"; wbI = "I1: MOV"; action = "RAW Hazard Stall 2"; totalStalls++; }
        else if (c === 5) { exI = "I2: SUB"; action = "WB Ready"; }
        else if (c >= 6) { ifI = "I3: CMP"; exI = "I2: SUB"; action = "Resumed"; }
      }
      const tr = document.createElement("tr");
      tr.innerHTML = `<td>${c}${c === this.pipelineCycle ? " ◀" : ""}</td><td>${ifI}</td><td>${idI}</td><td>${exI}</td><td>${memI}</td><td>${wbI}</td><td style="color:${action.includes("Hazard") ? "var(--rose)" : "var(--emerald)"};">${action}</td>`;
      tbody.appendChild(tr);
    }
    document.getElementById("pipe-metric-cycle").textContent = this.pipelineCycle;
    document.getElementById("pipe-metric-stalls").textContent = totalStalls;
    document.getElementById("pipe-metric-cpi").textContent = ((this.pipelineCycle + totalStalls) / Math.max(1, Math.min(5, this.pipelineCycle))).toFixed(2);
  }

  renderJavaDashboard() {
    this.zonesData.forEach((z) => {
      const p = z.zoneName.toLowerCase();
      const tEl = document.getElementById(`java-${p}-temp`);
      const cEl = document.getElementById(`java-${p}-comp`);
      const sEl = document.getElementById(`java-${p}-status`);
      if (tEl) tEl.textContent = `${z.currentTemperature.toFixed(1)} °C`;
      if (cEl) cEl.textContent = z.compressorOn ? "ON" : "OFF";
      if (sEl) sEl.textContent = z.status;
    });
  }

  async fetchJavaLogs() {
    const res = await this.apiFetch("/api/logs");
    const consoleEl = document.getElementById("java-log-console");
    if (consoleEl && res.ok && Array.isArray(res.data)) {
      consoleEl.innerHTML = res.data.map((l) => `
        <div class="log-row">
          <span class="muted-xs">${this.escapeHtml(l.timestamp)}</span>
          <span class="log-tag ${this.escapeHtml((l.category || "server").toLowerCase())}">${this.escapeHtml(l.category)}</span>
          <span>${this.escapeHtml(l.message)}</span>
        </div>
      `).join("");
      consoleEl.scrollTop = consoleEl.scrollHeight;
    }
  }

  async launchSwingDesktop() {
    const res = await this.apiFetch("/api/java/launch-swing", { method: "POST" });
    this.showToast(res.data?.message || "Swing launch requested", res.data?.success ? "success" : "warn");
  }

  // =========================================================================
  // SETTINGS, BACKEND ENDPOINT, PWA & ADMIN USER CREATION
  // =========================================================================

  async saveBackendEndpoint() {
    const val = document.getElementById("settings-api-url")?.value?.trim() || "";
    this.platform.setApiBaseUrl(val);
    document.getElementById("settings-conn-diagnostic").textContent = `Active endpoint: ${val || "Same-origin"}`;
    this.showToast("Backend URL updated. Reconnecting...", "info");
    await this.checkAuthAndBoot();
  }

  async testBackendEndpoint() {
    const val = document.getElementById("settings-api-url")?.value?.trim() || "";
    const target = val ? val.replace(/\/+$/, "") + "/api/health" : this.platform.resolveUrl("/api/health");
    const diag = document.getElementById("settings-conn-diagnostic");
    try {
      const res = await fetch(target);
      const data = await res.json();
      if (diag) diag.textContent = `ONLINE (v${data.version || "3.0"} · DB=${data.databaseConnected} · C++=${data.cppEngineMode})`;
      this.showToast("Backend health check passed!", "success");
    } catch (err) {
      if (diag) diag.textContent = `Unreachable: ${err.message}`;
      this.showToast("Backend unreachable at " + target, "error");
    }
  }

  async enableNotifications() {
    const granted = await this.platform.requestNotificationPermission();
    localStorage.setItem("coldflow_notifications_enabled", granted ? "true" : "false");
    if (granted) {
      this.showToast("Alert notifications enabled!", "success");
      this.platform.sendAlertNotification("ColdFlow Notifications Active", "You will receive live alerts for thermal breaches.");
    } else {
      this.showToast("Notification permission was not granted by browser/OS.", "warn");
    }
  }

  async triggerPwaInstall() {
    if (this.platform.canInstallPwa()) {
      const accepted = await this.platform.promptPwaInstall();
      if (accepted) this.showToast("ColdFlow installed as desktop/mobile app!", "success");
    } else {
      this.showToast("Use your browser menu ('Install ColdFlow' / 'Add to Home Screen') over HTTPS or localhost.", "info");
    }
  }

  async submitCreateUser(e) {
    e.preventDefault();
    const username = document.getElementById("new-user-username")?.value?.trim();
    const displayName = document.getElementById("new-user-display")?.value?.trim();
    const password = document.getElementById("new-user-password")?.value;
    const role = document.getElementById("new-user-role")?.value || "OPERATOR";
    const res = await this.apiFetch("/api/auth/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, displayName, password, role })
    });
    if (res.ok && res.data?.success) {
      e.target.reset();
      this.showToast(`Provisioned ${username} (${role})`, "success");
    } else {
      this.showToast(res.data?.message || "Failed to create user.", "error");
    }
  }

  escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
}

window.addEventListener("DOMContentLoaded", () => {
  window.twin = new TwinController();
  window.controller = window.twin;
});
