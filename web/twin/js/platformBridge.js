/**
 * ColdFlow Cross-Platform Native Bridge (Web, PWA, Capacitor Android/iOS, Electron Windows)
 * Handles runtime detection, API base URL management, native status bar, splash screen,
 * hardware back-button routing, network state, PWA install prompts, and OS notifications.
 */
class ColdFlowPlatformBridge {
  constructor() {
    this.deferredInstallPrompt = null;
    this.pushToken = null;
    this.onBackButtonCallback = null;
    this.onNetworkChangeCallback = null;
    this.onInstallAvailableCallback = null;
    this.platform = this.detectPlatform();
    this.init();
  }

  detectPlatform() {
    if (window.coldflowElectron) {
      return "ELECTRON_WINDOWS";
    }
    if (window.Capacitor && typeof window.Capacitor.getPlatform === "function") {
      const p = window.Capacitor.getPlatform();
      if (p === "android") return "CAPACITOR_ANDROID";
      if (p === "ios") return "CAPACITOR_IOS";
    }
    if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) {
      return "PWA_STANDALONE";
    }
    return "WEB_BROWSER";
  }

  isNativeMobile() {
    return this.platform === "CAPACITOR_ANDROID" || this.platform === "CAPACITOR_IOS";
  }

  getApiBaseUrl() {
    const saved = localStorage.getItem("coldflow_api_base_url");
    if (saved && saved.trim()) {
      return saved.trim().replace(/\/+$/, "");
    }
    if (window.coldflowElectron && window.coldflowElectron.defaultApiBase) {
      return window.coldflowElectron.defaultApiBase;
    }
    if (this.isNativeMobile()) {
      // Emulator loopback default for Android or configurable remote endpoint
      return this.platform === "CAPACITOR_ANDROID" ? "http://10.0.2.2:8080" : "http://127.0.0.1:8080";
    }
    // Same-origin when served directly from ColdFlow Java HTTP Server
    if (window.location.protocol === "http:" || window.location.protocol === "https:") {
      return "";
    }
    return "http://127.0.0.1:8080";
  }

  setApiBaseUrl(url) {
    const clean = String(url || "").trim().replace(/\/+$/, "");
    if (!clean) {
      localStorage.removeItem("coldflow_api_base_url");
    } else {
      localStorage.setItem("coldflow_api_base_url", clean);
    }
  }

  resolveUrl(path) {
    const base = this.getApiBaseUrl();
    if (!base) return path;
    return base + (path.startsWith("/") ? path : "/" + path);
  }

  async init() {
    // 1. Register Service Worker for Web & PWA
    if ("serviceWorker" in navigator && (window.location.protocol === "https:" || window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost")) {
      if (!this.isNativeMobile() && this.platform !== "ELECTRON_WINDOWS") {
        navigator.serviceWorker.register("./sw.js").catch((err) => {
          console.warn("Service worker registration skipped:", err?.message || err);
        });
      }
    }

    // 2. Capture PWA install prompt
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e;
      if (this.onInstallAvailableCallback) {
        this.onInstallAvailableCallback(true);
      }
    });

    window.addEventListener("appinstalled", () => {
      this.deferredInstallPrompt = null;
      this.platform = "PWA_STANDALONE";
      if (this.onInstallAvailableCallback) {
        this.onInstallAvailableCallback(false);
      }
    });

    // 3. Online/Offline listeners
    window.addEventListener("online", () => this.onNetworkChangeCallback && this.onNetworkChangeCallback(true));
    window.addEventListener("offline", () => this.onNetworkChangeCallback && this.onNetworkChangeCallback(false));

    // 4. Initialize Capacitor Native Plugins if present
    await this.initCapacitorPlugins();
  }

  async initCapacitorPlugins() {
    const plugins = window.Capacitor?.Plugins;
    if (!plugins) return;

    try {
      if (plugins.StatusBar) {
        await plugins.StatusBar.setStyle({ style: "DARK" });
        if (this.platform === "CAPACITOR_ANDROID") {
          await plugins.StatusBar.setBackgroundColor({ color: "#0b111e" });
        }
      }
    } catch (_) {}

    try {
      if (plugins.SplashScreen) {
        setTimeout(() => {
          plugins.SplashScreen.hide().catch(() => {});
        }, 350);
      }
    } catch (_) {}

    try {
      if (plugins.App) {
        plugins.App.addListener("backButton", ({ canGoBack }) => {
          if (this.onBackButtonCallback) {
            const handled = this.onBackButtonCallback();
            if (handled) return;
          }
          if (canGoBack) {
            window.history.back();
          } else if (typeof plugins.App.exitApp === "function") {
            plugins.App.exitApp();
          }
        });
      }
    } catch (_) {}

    try {
      if (plugins.Network) {
        const status = await plugins.Network.getStatus();
        if (this.onNetworkChangeCallback) {
          this.onNetworkChangeCallback(Boolean(status.connected));
        }
        plugins.Network.addListener("networkStatusChange", (st) => {
          if (this.onNetworkChangeCallback) {
            this.onNetworkChangeCallback(Boolean(st.connected));
          }
        });
      }
    } catch (_) {}
  }

  canInstallPwa() {
    return Boolean(this.deferredInstallPrompt);
  }

  async promptPwaInstall() {
    if (!this.deferredInstallPrompt) return false;
    this.deferredInstallPrompt.prompt();
    const { outcome } = await this.deferredInstallPrompt.userChoice;
    this.deferredInstallPrompt = null;
    if (this.onInstallAvailableCallback) {
      this.onInstallAvailableCallback(false);
    }
    return outcome === "accepted";
  }

  async requestNotificationPermission() {
    const plugins = window.Capacitor?.Plugins;
    if (plugins?.LocalNotifications) {
      try {
        const perm = await plugins.LocalNotifications.requestPermissions();
        if (plugins.PushNotifications && localStorage.getItem("coldflow_push_configured") === "true" && perm.display === "granted") {
          try {
            const pPerm = await plugins.PushNotifications.requestPermissions();
            if (pPerm.receive === "granted") {
              plugins.PushNotifications.addListener("registration", (token) => {
                this.pushToken = token?.value || null;
              });
              await plugins.PushNotifications.register();
            }
          } catch (_) {}
        }
        return perm.display === "granted";
      } catch (_) {}
    }

    if ("Notification" in window) {
      if (Notification.permission === "granted") return true;
      if (Notification.permission !== "denied") {
        const res = await Notification.requestPermission();
        return res === "granted";
      }
    }
    return false;
  }

  async sendAlertNotification(title, body, tag = "coldflow-alert") {
    const enabled = localStorage.getItem("coldflow_notifications_enabled") === "true";
    if (!enabled) return;

    const plugins = window.Capacitor?.Plugins;
    if (plugins?.LocalNotifications) {
      try {
        await plugins.LocalNotifications.schedule({
          notifications: [{
            id: Math.floor(Date.now() % 1000000),
            title,
            body,
            schedule: { at: new Date(Date.now() + 200) }
          }]
        });
        return;
      } catch (_) {}
    }

    if (window.coldflowElectron && typeof window.coldflowElectron.notify === "function") {
      window.coldflowElectron.notify(title, body);
      return;
    }

    if ("Notification" in window && Notification.permission === "granted") {
      try {
        new Notification(title, {
          body,
          icon: "./icons/icon-192.png",
          tag,
          renotify: false
        });
      } catch (_) {}
    }
  }
}

window.ColdFlowPlatformBridge = ColdFlowPlatformBridge;
