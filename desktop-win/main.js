const { app, BrowserWindow, Menu, Notification, ipcMain, shell, protocol } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const http = require('node:http');

const DEFAULT_PORT = Number(process.env.COLDFLOW_SERVER_PORT || 8080);
const DEFAULT_HOST = '127.0.0.1';
const REMOTE_BACKEND_URL = (process.env.COLDFLOW_BACKEND_URL || '').trim().replace(/\/+$/, '');
const DEFAULT_API_BASE = REMOTE_BACKEND_URL || `http://${DEFAULT_HOST}:${DEFAULT_PORT}`;
const VERIFY_STARTUP = process.argv.includes('--verify-startup');
const VERIFY_OUT_ARG = process.argv.find((a) => a.startsWith('--verify-out='));
const VERIFY_OUT_PATH = VERIFY_OUT_ARG ? VERIFY_OUT_ARG.slice('--verify-out='.length) : '';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'coldflow',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

let mainWindow = null;
let backendProcess = null;
let startedBackendLocally = false;
let backendState = { managed: false, running: false, url: DEFAULT_API_BASE, error: null };

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.html': return 'text/html; charset=UTF-8';
    case '.css': return 'text/css; charset=UTF-8';
    case '.js':
    case '.mjs': return 'application/javascript; charset=UTF-8';
    case '.webmanifest': return 'application/manifest+json; charset=UTF-8';
    case '.json': return 'application/json; charset=UTF-8';
    case '.png': return 'image/png';
    case '.svg': return 'image/svg+xml';
    case '.ico': return 'image/x-icon';
    case '.woff2': return 'font/woff2';
    default: return 'application/octet-stream';
  }
}

function checkBackendHealth(baseUrl, timeoutMs = 1500) {
  return new Promise((resolve) => {
    try {
      const url = new URL('/api/health', baseUrl);
      const req = http.get(url, { timeout: timeoutMs }, (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 500);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    } catch {
      resolve(false);
    }
  });
}

function findJavaExecutable() {
  const candidates = [
    process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java.exe') : '',
    'C:\\Program Files\\Microsoft\\jdk-21.0.12.101-hotspot\\bin\\java.exe',
    'java'
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (candidate === 'java' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'java';
}

function resolveWorkspaceBackendRoot() {
  const candidates = [
    path.resolve(__dirname, '..'),
    path.resolve(process.resourcesPath || '', 'backend')
  ];
  for (const root of candidates) {
    if (fs.existsSync(path.join(root, 'Java', 'bin')) && fs.existsSync(path.join(root, 'Java', 'lib'))) {
      return root;
    }
  }
  return null;
}

async function ensureLocalBackendIfAvailable() {
  if (REMOTE_BACKEND_URL || process.argv.includes('--no-local-backend')) {
    backendState = { managed: false, running: await checkBackendHealth(DEFAULT_API_BASE), url: DEFAULT_API_BASE, error: null };
    return;
  }

  const alreadyUp = await checkBackendHealth(DEFAULT_API_BASE, 1000);
  if (alreadyUp) {
    backendState = { managed: false, running: true, url: DEFAULT_API_BASE, error: null };
    return;
  }

  const backendRoot = resolveWorkspaceBackendRoot();
  if (!backendRoot) {
    backendState = {
      managed: false,
      running: false,
      url: DEFAULT_API_BASE,
      error: 'No local ColdFlow Java backend bundle found; configure remote URL in Settings.'
    };
    return;
  }

  const javaExe = findJavaExecutable();
  const cp = `${path.join(backendRoot, 'Java', 'bin')};${path.join(backendRoot, 'Java', 'lib', '*')}`;
  const args = [
    '-DCOLDFLOW_ALLOW_LOOPBACK_SHUTDOWN=true',
    '-cp', cp,
    'coldflow.Main',
    `--port=${DEFAULT_PORT}`,
    `--host=${DEFAULT_HOST}`
  ];

  backendProcess = spawn(javaExe, args, {
    cwd: backendRoot,
    env: { ...process.env, COLDFLOW_ALLOW_LOOPBACK_SHUTDOWN: 'true' },
    stdio: 'ignore',
    windowsHide: true
  });
  startedBackendLocally = true;

  backendProcess.on('exit', () => {
    backendProcess = null;
    backendState.running = false;
    mainWindow?.webContents.send('coldflow:backend-status-changed', backendState);
  });

  for (let i = 0; i < 20; i++) {
    if (await checkBackendHealth(DEFAULT_API_BASE, 800)) {
      backendState = { managed: true, running: true, url: DEFAULT_API_BASE, error: null };
      return;
    }
    await new Promise((r) => setTimeout(r, 300));
  }

  backendState = { managed: true, running: false, url: DEFAULT_API_BASE, error: 'Backend startup timed out' };
}

function stopLocalBackend() {
  if (!startedBackendLocally) return;
  try {
    const req = http.request(new URL('/api/shutdown', DEFAULT_API_BASE), { method: 'POST', timeout: 1000 });
    req.on('error', () => {});
    req.end();
  } catch {}
  if (backendProcess && !backendProcess.killed) {
    try { backendProcess.kill(); } catch {}
  }
  backendProcess = null;
  startedBackendLocally = false;
}

function resolveWebRoot() {
  const localCopy = path.join(__dirname, 'web');
  if (fs.existsSync(path.join(localCopy, 'index.html'))) return localCopy;
  return path.resolve(__dirname, '..', 'web', 'twin');
}

function registerColdFlowProtocol() {
  const webRoot = path.resolve(resolveWebRoot());
  protocol.handle('coldflow', async (request) => {
    try {
      const reqUrl = new URL(request.url);
      let rel = decodeURIComponent(reqUrl.pathname || '/');
      if (rel === '/' || rel === '') rel = '/index.html';
      const normalized = path.resolve(webRoot, rel.replace(/^\/+/, ''));
      if (!normalized.startsWith(webRoot) || !fs.existsSync(normalized) || fs.statSync(normalized).isDirectory()) {
        return new Response('Not Found', { status: 404 });
      }
      const data = await fs.promises.readFile(normalized);
      return new Response(data, {
        status: 200,
        headers: { 'Content-Type': getMimeType(normalized) }
      });
    } catch (err) {
      return new Response(String(err), { status: 500 });
    }
  });
}

function createApplicationMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Reload ColdFlow',
          accelerator: 'CmdOrCtrl+R',
          click: () => mainWindow?.reload()
        },
        { type: 'separator' },
        { role: 'quit', label: 'Exit ColdFlow' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'close' }]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const iconPath = fs.existsSync(path.join(__dirname, 'assets', 'icon.ico'))
    ? path.join(__dirname, 'assets', 'icon.ico')
    : path.join(__dirname, 'assets', 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    show: !VERIFY_STARTUP,
    title: 'ColdFlow Digital Twin & WMS',
    backgroundColor: '#060b16',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--coldflow-api-base=${DEFAULT_API_BASE}`]
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!targetUrl.startsWith('coldflow://')) {
      event.preventDefault();
    }
  });

  if (VERIFY_STARTUP) {
    const errors = [];
    mainWindow.webContents.on('console-message', (_ev, level, message) => {
      if (level >= 3) errors.push(message);
    });
    mainWindow.webContents.on('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 900));
      try {
        const result = await mainWindow.webContents.executeJavaScript(`({
          origin: location.origin,
          title: document.title,
          hasBridge: Boolean(window.coldflowElectron),
          platform: window.coldflowElectron?.platform || null,
          defaultApiBase: window.coldflowElectron?.defaultApiBase || null,
          sidebarCount: document.querySelectorAll('.nav-item').length,
          hasController: Boolean(window.twin)
        })`);
        const outPayload = { ...result, consoleErrors: errors };
        if (VERIFY_OUT_PATH) {
          fs.writeFileSync(VERIFY_OUT_PATH, JSON.stringify(outPayload, null, 2));
        }
        console.log('ELECTRON_SMOKE_OK:', JSON.stringify(outPayload));
        stopLocalBackend();
        app.exit(errors.length > 0 ? 1 : 0);
      } catch (err) {
        if (VERIFY_OUT_PATH) {
          fs.writeFileSync(VERIFY_OUT_PATH, JSON.stringify({ error: String(err) }));
        }
        console.error('ELECTRON_SMOKE_FAILED:', err);
        stopLocalBackend();
        app.exit(1);
      }
    });
  }

  mainWindow.loadURL('coldflow://app/index.html');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.coldflow.digitaltwin.desktop');
    registerColdFlowProtocol();
    createApplicationMenu();
    await ensureLocalBackendIfAvailable();
    createWindow();
  });

  ipcMain.on('coldflow:notify', (_ev, payload) => {
    if (!Notification.isSupported()) return;
    new Notification({
      title: String(payload?.title || 'ColdFlow Alert'),
      body: String(payload?.body || ''),
      icon: fs.existsSync(path.join(__dirname, 'assets', 'icon.png'))
        ? path.join(__dirname, 'assets', 'icon.png')
        : undefined
    }).show();
  });

  ipcMain.handle('coldflow:backend-status', () => backendState);

  app.on('window-all-closed', () => {
    stopLocalBackend();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    stopLocalBackend();
  });
}
