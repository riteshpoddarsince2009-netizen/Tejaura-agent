const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  Notification,
  globalShortcut,
  ipcMain,
  safeStorage,
} = require('electron');
const { executeDesktopTool } = require('./tools.cjs');

const DEFAULT_CONTROL_PLANE = 'http://127.0.0.1:3000';
const STATE_FILE = 'companion-state.json';
const SCREENSHOT_DIR = path.join(app.getPath('userData'), 'screenshots');

let mainWindow = null;
let state = { device_id: '', public_key: '', encrypted_private_key: '' };
let privateKeyPem = '';
let activeSession = null;
let activeHud = null;
let lastError = '';
let pollTimer = null;
let polling = false;

function validateControlPlaneUrl(value) {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname.toLowerCase());
  if (url.username || url.password) throw new Error('Control-plane URL must not contain credentials.');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('Control-plane URL must use HTTPS unless it is localhost.');
  }
  return url.toString().replace(/\/$/, '');
}

const controlPlaneUrl = validateControlPlaneUrl(
  process.env.TEJAURA_CONTROL_PLANE_URL || DEFAULT_CONTROL_PLANE,
);

function statePath() {
  return path.join(app.getPath('userData'), STATE_FILE);
}

function loadState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath(), 'utf8'));
    state = {
      device_id: typeof parsed.device_id === 'string' ? parsed.device_id : '',
      public_key: typeof parsed.public_key === 'string' ? parsed.public_key : '',
      encrypted_private_key:
        typeof parsed.encrypted_private_key === 'string' ? parsed.encrypted_private_key : '',
    };
    if (state.encrypted_private_key && safeStorage.isEncryptionAvailable()) {
      privateKeyPem = safeStorage.decryptString(
        Buffer.from(state.encrypted_private_key, 'base64'),
      );
    }
  } catch {
    state = { device_id: '', public_key: '', encrypted_private_key: '' };
    privateKeyPem = '';
  }
}

function saveState() {
  const payload = {
    device_id: state.device_id,
    public_key: state.public_key,
    encrypted_private_key: state.encrypted_private_key,
  };
  fs.mkdirSync(path.dirname(statePath()), { recursive: true, mode: 0o700 });
  fs.writeFileSync(statePath(), JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
}

function signRequest(method, requestPath, timestamp, nonce) {
  const payload = `${method.toUpperCase()}\n${requestPath}\n${timestamp}\n${nonce}`;
  return crypto.sign('sha256', Buffer.from(payload), privateKeyPem).toString('base64');
}

function signedHeaders(method, requestPath) {
  const timestamp = new Date().toISOString();
  const nonce = crypto.randomUUID();
  return {
    'x-tejaura-device': `${state.device_id}:${timestamp}:${nonce}:${signRequest(
      method,
      requestPath,
      timestamp,
      nonce,
    )}`,
  };
}

async function requestJson(method, requestPath, body, signed = true) {
  const url = `${controlPlaneUrl}${requestPath}`;
  const response = await fetch(url, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(signed && state.device_id && privateKeyPem
        ? signedHeaders(method, requestPath.split('?')[0])
        : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    const error = new Error(payload.error || `Control plane returned HTTP ${response.status}.`);
    error.code = payload.code || 'DESKTOP_REQUEST_FAILED';
    throw error;
  }
  return payload.data;
}

async function pair(input) {
  const code = typeof input?.code === 'string' ? input.code.trim() : '';
  const deviceName = typeof input?.deviceName === 'string' ? input.deviceName.trim() : '';
  if (!code || deviceName.length < 2) throw new Error('A pairing code and device name are required.');
  const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const data = await requestJson(
    'POST',
    '/api/v1/desktop/pair',
    { code, device_name: deviceName, public_key: publicKey },
    false,
  );
  state.device_id = data.device.device_id;
  state.public_key = publicKey;
  privateKeyPem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  if (safeStorage.isEncryptionAvailable()) {
    state.encrypted_private_key = safeStorage
      .encryptString(privateKeyPem)
      .toString('base64');
  } else {
    state.encrypted_private_key = '';
  }
  saveState();
  lastError = '';
  return { paired: true, device_id: state.device_id };
}

function notify(title, body) {
  if (Notification.isSupported()) {
    new Notification({ title, body, silent: false }).show();
  }
}

async function emergencyStop(reason = 'Owner pressed the desktop emergency-stop hotkey.') {
  if (!activeSession?.session_id) throw new Error('No active desktop session.');
  const data = await requestJson('POST', '/api/v1/desktop/device/emergency-stop', {
    session_id: activeSession.session_id,
    reason,
  });
  activeSession = data.session;
  activeHud = null;
  broadcastStatus();
  return data;
}

function broadcastStatus() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('companion:status', {
    paired: Boolean(state.device_id && privateKeyPem),
    device_id: state.device_id,
    control_plane: controlPlaneUrl,
    session: activeSession,
    hud: activeHud,
    last_error: lastError,
  });
}

async function pollOnce() {
  if (polling || !state.device_id || !privateKeyPem) return;
  polling = true;
  try {
    const sessionData = await requestJson('GET', '/api/v1/desktop/device/active-session');
    activeSession = sessionData.session;
    activeHud = null;
    if (activeSession) {
      const hudData = await requestJson(
        'GET',
        `/api/v1/desktop/device/session?session_id=${encodeURIComponent(activeSession.session_id)}`,
      );
      activeHud = hudData.hud;
      const next = await requestJson('GET', '/api/v1/desktop/device/next');
      if (next.action) {
        await executeAction(next.action, activeHud);
      }
    }
    lastError = '';
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Desktop polling failed.';
  } finally {
    polling = false;
    broadcastStatus();
  }
}

async function executeAction(action, hud) {
  let result;
  let status = 'completed';
  let failureCode = null;
  try {
    if (action.visible_session_required && !hud?.visible) {
      throw new Error('A visible desktop session is required.');
    }
    result = await executeDesktopTool(action.tool_name, action.args, {
      screenshotDir: SCREENSHOT_DIR,
      visibleSession: hud?.visible === true,
      gestureEnabled: hud?.session?.gesture_enabled === true,
      notify,
    });
  } catch (err) {
    status = 'failed';
    failureCode = err instanceof Error ? err.message.slice(0, 120) : 'DESKTOP_TOOL_FAILED';
    result = { error: failureCode };
  }
  const evidence = [
    `desktop:${action.action_id}:${status}`,
    JSON.stringify(result).slice(0, 1_000),
  ];
  await requestJson('POST', `/api/v1/desktop/device/actions/${action.action_id}/result`, {
    status,
    result,
    evidence,
    failure_code: failureCode || undefined,
  });
}

async function speak(text) {
  const data = await requestJson('POST', '/api/v1/desktop/device/voice/speak', { text });
  return data;
}

async function transcribe(audioBase64, mimeType) {
  const data = await requestJson('POST', '/api/v1/desktop/device/voice/transcribe', {
    audio_base64: audioBase64,
    mime_type: mimeType || 'audio/webm',
  });
  return data;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 430,
    height: 720,
    minWidth: 380,
    minHeight: 600,
    backgroundColor: '#0e1012',
    title: 'TEJAURA Companion',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  loadState();
  createWindow();
  globalShortcut.register('CommandOrControl+Shift+Escape', () => {
    emergencyStop().catch((err) => {
      lastError = err instanceof Error ? err.message : 'Emergency stop failed.';
      broadcastStatus();
    });
  });
  pollTimer = setInterval(() => {
    pollOnce().catch(() => undefined);
  }, 1_500);
  pollTimer.unref?.();
  pollOnce().catch(() => undefined);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (pollTimer) clearInterval(pollTimer);
});

ipcMain.handle('companion:status', () => ({
  paired: Boolean(state.device_id && privateKeyPem),
  device_id: state.device_id,
  control_plane: controlPlaneUrl,
  session: activeSession,
  hud: activeHud,
  last_error: lastError,
}));
ipcMain.handle('companion:pair', async (_event, input) => pair(input));
ipcMain.handle('companion:refresh', async () => {
  await pollOnce();
  return { session: activeSession, hud: activeHud, last_error: lastError };
});
ipcMain.handle('companion:stop', async (_event, reason) => emergencyStop(reason));
ipcMain.handle('companion:speak', async (_event, text) => speak(String(text ?? '')));
ipcMain.handle('companion:transcribe', async (_event, input) =>
  transcribe(String(input?.audio_base64 ?? ''), String(input?.mime_type ?? 'audio/webm')),
);
ipcMain.handle('companion:quit', () => app.quit());
