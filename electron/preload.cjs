const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lumendropDesktop', {
  isElectron: true,
  platform: process.platform,
  onOpenFiles: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payloads) => {
      if (Array.isArray(payloads)) {
        callback(payloads);
      }
    };
    ipcRenderer.on('lumendrop:open-files', listener);
    return () => ipcRenderer.removeListener('lumendrop:open-files', listener);
  },
  signalReady: () => {
    ipcRenderer.send('lumendrop:renderer-ready');
  },
  toggleFullscreen: () => {
    ipcRenderer.send('lumendrop:toggle-fullscreen');
  },
  openExternal: (url) => {
    ipcRenderer.send('lumendrop:open-external', url);
  },
});
