const { contextBridge, ipcRenderer } = require('electron');

function resolveDefaultApiBase() {
  const arg = process.argv.find((a) => a.startsWith('--coldflow-api-base='));
  if (arg) {
    return arg.slice('--coldflow-api-base='.length);
  }
  return 'http://127.0.0.1:8080';
}

contextBridge.exposeInMainWorld('coldflowElectron', {
  platform: 'ELECTRON_WINDOWS',
  defaultApiBase: resolveDefaultApiBase(),
  notify: (title, body) => ipcRenderer.send('coldflow:notify', { title, body }),
  getBackendStatus: () => ipcRenderer.invoke('coldflow:backend-status'),
  onBackendStatus: (cb) => {
    if (typeof cb === 'function') {
      ipcRenderer.on('coldflow:backend-status-changed', (_ev, status) => cb(status));
    }
  }
});
