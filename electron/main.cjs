const { app, BrowserWindow, ipcMain, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const ALLOWED_MEDIA_EXTS = /\.(mp3|wav|ogg|m4a|aac|flac|opus|webm|lrc|txt)$/i;

const MIME_MAP = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
  '.lrc': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

// Enable hardware GPU acceleration and WebGPU where drivers support it
app.commandLine.appendSwitch('enable-unsafe-webgpu');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
if (process.platform === 'linux') {
  // Support native Ubuntu Wayland (with fractional scaling) and X11/XWayland seamlessly
  app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
  app.commandLine.appendSwitch('enable-features', 'WaylandWindowDecorations,VaapiVideoDecodeLinuxGL');
  if (process.env.LUMENDROP_VULKAN === '1') {
    app.commandLine.appendSwitch('enable-features', 'Vulkan,WaylandWindowDecorations,VaapiVideoDecodeLinuxGL');
  }
  // Ubuntu 24.04+ restricts unprivileged userns for unpackaged/AppImage sandboxes
  if (process.env.APPIMAGE || process.env.LUMENDROP_NO_SANDBOX === '1') {
    app.commandLine.appendSwitch('no-sandbox');
  }
}

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
  app.quit();
}

let mainWindow = null;
let rendererReady = false;
const pendingFilePaths = [];

function extractSupportedPaths(argv) {
  if (!Array.isArray(argv)) return [];
  return argv
    .filter((arg) => typeof arg === 'string' && !arg.startsWith('-') && ALLOWED_MEDIA_EXTS.test(arg))
    .filter((filePath) => {
      try {
        return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
      } catch {
        return false;
      }
    });
}

function dispatchFilesToWindow(filePaths) {
  if (!mainWindow || mainWindow.isDestroyed() || filePaths.length === 0) return;

  const payloads = [];
  for (const filePath of filePaths) {
    try {
      const data = fs.readFileSync(filePath);
      const ext = path.extname(filePath).toLowerCase();
      payloads.push({
        name: path.basename(filePath),
        mimeType: MIME_MAP[ext] || 'application/octet-stream',
        data: new Uint8Array(data),
      });
    } catch {
      // Ignore unreadable files
    }
  }

  if (payloads.length > 0) {
    mainWindow.webContents.send('lumendrop:open-files', payloads);
  }
}

function queueOrSendFiles(filePaths) {
  const valid = extractSupportedPaths(filePaths);
  if (valid.length === 0) return;
  if (rendererReady && mainWindow && !mainWindow.isDestroyed()) {
    dispatchFilesToWindow(valid);
  } else {
    pendingFilePaths.push(...valid);
  }
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'public', 'pwa-512x512.png');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#06070a',
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  // Route external https:// links (e.g., lrc.red attribution) to the OS default browser,
  // while letting ?aspect=native local child tabs open cleanly inside Electron.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const isLocal =
          parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
        if (!isLocal) {
          void shell.openExternal(url);
          return { action: 'deny' };
        }
      }
    } catch {
      return { action: 'deny' };
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        backgroundColor: '#06070a',
        autoHideMenuBar: true,
      },
    };
  });

  const isDev = process.argv.includes('--dev') || Boolean(process.env.LUMENDROP_DEV_URL);
  if (isDev) {
    const devUrl = process.env.LUMENDROP_DEV_URL || 'http://localhost:3000';
    void mainWindow.loadURL(devUrl);
  } else {
    const distHtml = path.join(__dirname, '..', 'dist', 'index.html');
    void mainWindow.loadFile(distHtml);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    rendererReady = false;
  });
}

ipcMain.on('lumendrop:renderer-ready', () => {
  rendererReady = true;
  if (pendingFilePaths.length > 0) {
    const queued = pendingFilePaths.splice(0, pendingFilePaths.length);
    dispatchFilesToWindow(queued);
  }
});

ipcMain.on('lumendrop:toggle-fullscreen', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setFullScreen(!mainWindow.isFullScreen());
});

ipcMain.on('lumendrop:open-external', (_event, targetUrl) => {
  if (typeof targetUrl !== 'string') return;
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      void shell.openExternal(parsed.toString());
    }
  } catch {
    // Ignore malformed URLs
  }
});

app.on('open-file', (event, filePath) => {
  event.preventDefault();
  queueOrSendFiles([filePath]);
});

app.on('second-instance', (_event, argv) => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
  queueOrSendFiles(argv);
});

app.whenReady().then(() => {
  queueOrSendFiles(process.argv);
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
