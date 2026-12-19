const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, Tray, Menu, nativeTheme, screen, globalShortcut, clipboard } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { Store, atomic, selectProfile } = require('./core/store.cjs');
const { Engine } = require('./core/engine.cjs');
const { sourceGuard } = require('./core/obs.cjs');
const { createServer, PORT } = require('./core/server.cjs');
const { TwitchAuth } = require('./core/twitch-auth.cjs');
const { Twitch } = require('./core/twitch.cjs');
const { ObsRecovery } = require('./core/obs-control.cjs');
const { prepareObs } = require('./core/obs-setup.cjs');
const { CaptchaInput } = require('./core/captcha-input.cjs');
const { ControlsInput } = require('./core/controls-input.cjs');
const { INPUT_EFFECTS } = require('./core/model.cjs');
const { createDesktopWindow } = require('./core/desktop-window.cjs');
const { normalizeMedia, copyMedia } = require('./core/fullscreen.cjs');
const test = process.argv.includes('--test-mode');
const startTray = process.argv.includes('--start-tray');
let startupError;
try { app.setPath('userData', selectProfile(path.join(app.getPath('appData'), 'DudosDesk'), test, process.env.DUDOS_DESK_TEST_DATA)); }
catch (error) { startupError = error; }
app.setAppUserModelId('com.fermionaplay.dudosdesk');
const primary = startupError ? true : app.requestSingleInstanceLock();
if (!primary) app.quit();
const profile = app.getPath('userData');
const editorUrl = pathToFileURL(path.join(__dirname, 'ui/index.html')).href;
const effectUrl = pathToFileURL(path.join(__dirname, 'overlay/index.html')).href;
let win, tray, store, engine, server, port, effectWindow, auth, twitch, recovery, sourceTimer, closing = false, shortcut = false;
let captchaInput, controlsInput, quitReady = false;
let frostWindow;

function show() { if (win && !win.isDestroyed()) { win.show(); if (win.isMinimized()) win.restore(); win.focus(); } }
function secretLoad() {
  const file = path.join(profile, 'obs.bin');
  if (!fs.existsSync(file)) return '';
  if (!safeStorage.isEncryptionAvailable()) throw Error('secureStorage');
  return safeStorage.decryptString(fs.readFileSync(file));
}
function privateSave(name, value) {
  if (!safeStorage.isEncryptionAvailable()) throw Error('secureStorage');
  atomic(path.join(profile, name), safeStorage.encryptString(JSON.stringify(value)));
}
function privateLoad(name) {
  const file = path.join(profile, name);
  if (!fs.existsSync(file)) return null;
  if (!safeStorage.isEncryptionAvailable()) throw Error('secureStorage');
  return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
}
function theme() { nativeTheme.themeSource = store.settings().theme; win?.setBackgroundColor(store.settings().theme === 'dark' ? '#191e21' : '#f4f7f8'); }
function state() {
  return { version: app.getVersion(), effects: store.effects(), settings: store.settings(), runtime: engine.view(),
    overlayUrl: `http://127.0.0.1:${port}/overlay#${store.meta('overlayKey')}`, obsConnected: server.connected(), history: store.history(), purchases: twitch.purchases(),
    displays: screen.getAllDisplays().map((d, i) => ({ id: String(d.id), label: d.label || `Display ${i + 1}`, width: d.size.width, height: d.size.height })),
    hasPassword: fs.existsSync(path.join(profile, 'obs.bin')), auth: auth.view(), twitch: twitch.view(), obsRecovery: recovery.view(), waitForObs: store.meta('waitForObs') !== false, profile, shortcut, test,
    mediaUrls: Object.fromEntries(store.effects().filter(e => e.kind === 'fullscreen').map(e => [e.id, { mediaUrl: server.mediaUrl(e.file), soundUrl: e.sound ? server.mediaUrl(e.sound) : '' }])) };
}
function secureWindow(window, url) {
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => { if (target !== url) event.preventDefault(); });
}

// Passive windows do not request focus; captchas intentionally receive input.
async function syncDesktop() {
  if (test || closing) return;
  const active = engine.active;
  captchaInput?.stop();
  void controlsInput?.stop();
  if (effectWindow && !effectWindow.isDestroyed()) { effectWindow.destroy(); effectWindow = null; }
  if (!active) return;
  if (INPUT_EFFECTS.includes(active.id)) {
    if (!shortcut) { store.log('inputWarning', { effect: active.id, reason: 'inputSafetyUnavailable' }); engine.finish(active.eventId, 'inputUnavailable'); return; }
    void controlsInput.start(active);
  }
  const interactive = active.id.endsWith('captcha');
  const display = screen.getAllDisplays().find(d => String(d.id) === store.settings().displayId) || screen.getPrimaryDisplay();
  const window = createDesktopWindow(BrowserWindow, display, interactive, path.join(__dirname, 'effect-preload.cjs'));
  effectWindow = window;
  secureWindow(window, effectUrl);
  window.once('closed', () => {
    captchaInput?.stop(active.eventId);
    void controlsInput?.stop(active.eventId);
    if (!closing && INPUT_EFFECTS.includes(active.id) && engine.active?.eventId === active.eventId) engine.finish(active.eventId, 'renderFailed');
  });
  window.on('blur', () => captchaInput?.stop(active.eventId));
  window.webContents.once('render-process-gone', () => { if (engine.active?.eventId === active.eventId) engine.finish(active.eventId, 'renderFailed'); });
  window.once('unresponsive', () => { if (engine.active?.eventId === active.eventId) engine.finish(active.eventId, 'renderFailed'); });
  try {
    await window.loadURL(effectUrl);
    if (window.isDestroyed()) return;
    if (engine.active?.eventId !== active.eventId || closing) { window.destroy(); return; }
    if (!interactive) window.showInactive();
  } catch { if (engine.active?.eventId === active.eventId) engine.finish(active.eventId, 'renderFailed'); }
}

// Keep frost independent of the regular queue and never take focus from games.
async function syncFrost(layers) {
  if (test || closing) return;
  if (!layers.length) {
    if (frostWindow && !frostWindow.isDestroyed()) frostWindow.destroy();
    frostWindow = null;
    return;
  }
  if (frostWindow && !frostWindow.isDestroyed()) {
    if (!frostWindow.webContents.isLoading()) frostWindow.webContents.send('frost:state', layers);
    return;
  }
  const display = screen.getAllDisplays().find(d => String(d.id) === store.settings().displayId) || screen.getPrimaryDisplay();
  try {
    const window = createDesktopWindow(BrowserWindow, display, false, path.join(__dirname, 'overlay/frost-preload.cjs'));
    frostWindow = window;
    const url = pathToFileURL(path.join(__dirname, 'overlay/frost.html')).href;
    secureWindow(window, url);
    await window.loadURL(url);
    if (window.isDestroyed() || closing || window !== frostWindow) return;
    window.webContents.send('frost:state', engine.frost.layers);
    window.showInactive();
  } catch {
    if (!closing && engine.frost.layers === layers) {
      store.log('renderFailed', { effect: 'frost' });
      if (frostWindow && !frostWindow.isDestroyed()) frostWindow.destroy();
    }
  }
}

app.on('second-instance', show);
app.whenReady().then(async () => {
  if (!primary) return;
  if (startupError) throw startupError;
  store = new Store(profile); store.backup();
  captchaInput = new CaptchaInput({
    file: path.join(app.isPackaged ? process.resourcesPath : __dirname, 'native/CaptchaInput.exe'),
    report: reason => store.log('captchaInputWarning', { reason })
  });
  engine = new Engine(store, { guard: settings => sourceGuard(settings, secretLoad()), ready: () => store.meta('waitForObs') === false || !!server?.connected() });
  controlsInput = new ControlsInput({
    file: path.join(app.isPackaged ? process.resourcesPath : __dirname, 'native/ControlsInput.exe'),
    ready: eventId => { if (engine.active?.eventId === eventId) store.log('inputReady', { effect: engine.active.id, user: engine.active.user, eventId }); },
    ended: (eventId, reason) => {
      if (engine?.active?.eventId !== eventId) return;
      store.log('inputWarning', { effect: engine.active.id, reason });
      if (reason === 'inputEmergency') engine.stop();
      else {
        if (reason === 'inputFocusLost') {
          try { engine.pause(true); } catch { engine.stop(); return; }
        }
        engine.finish(eventId, reason);
      }
    }
  });
  server = createServer({ store, engine, root: __dirname, port: test ? 0 : PORT });
  port = await server.listen();
  auth = new TwitchAuth({ saved: privateLoad('auth.bin'), pending: privateLoad('pending-auth.bin'), save: value => privateSave('auth.bin', value), savePending: value => privateSave('pending-auth.bin', value) });
  twitch = new Twitch({ auth, store, engine });
  recovery = new ObsRecovery({
    overlay: { url: () => `http://127.0.0.1:${port}/overlay#${store.meta('overlayKey')}`, view: () => ({ obsClients: server.connected() ? 1 : 0 }) },
    engine: { playing: () => !!engine.active || !!engine.frost.layers.length },
    store: { meta: (key, fallback) => store.meta(key) ?? fallback, log: message => store.log('obsRecovery', { reason: message }) },
    config: test ? null : privateLoad('obs-control.bin')
  });
  auth.on('authorized', () => { if (!test) { engine.stop(); void twitch.connect(); } });
  auth.on('expired', () => twitch.stop());
  sourceTimer = setInterval(() => engine.pump(), 500); sourceTimer.unref();
  if (!test) { recovery.start(); auth.resume(); if (auth.saved) void twitch.connect(); }
  win = new BrowserWindow({ width: 1280, height: 860, minWidth: 900, minHeight: 680, title: 'Dudos Desk', show: false,
    icon: path.join(__dirname, 'assets/icon.ico'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true } });
  secureWindow(win, editorUrl);
  require('./core/taskbar.cjs').attachTaskbar({ app, shell, ipcMain, win, test, name: 'Dudos Desk', appId: 'com.fermionaplay.dudosdesk' });
  win.on('closed', () => { if (!closing) app.quit(); });
  win.webContents.session.setPermissionRequestHandler((_, __, cb) => cb(false));
  let lastEvent = null;
  let lastFrost = null;
  engine.on('change', value => {
    if (value.frost !== lastFrost) { lastFrost = value.frost; void syncFrost(value.frost); }
    const id = value.active?.eventId || null;
    if (id !== lastEvent) { lastEvent = id; void syncDesktop(); }
    else if (effectWindow && !effectWindow.isDestroyed()) effectWindow.webContents.send('effect:state', server.present(value.active));
  });
  const actions = {
    state,
    addMedia: async () => {
      const picked = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Video / Image', extensions: ['mp4', 'webm', 'png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
      if (picked.canceled) return [];
      if (picked.filePaths.length > 100 || store.effects().length + picked.filePaths.length > 507) throw Error('tooManyMedia');
      const added = [];
      for (const source of picked.filePaths) {
        const effect = normalizeMedia('media-' + randomUUID(), { title: path.basename(source).slice(0, 120), file: copyMedia(profile, source) });
        store.saveEffect(effect.id, effect); added.push(effect);
      }
      return added;
    },
    removeMedia: async id => {
      if (!store.effects().some(e => e.id === id && e.kind === 'fullscreen')) throw Error('unknownEffect');
      const result = await dialog.showMessageBox(win, { type: 'question', message: 'Удалить элемент Dudos Lite? / Delete this Dudos Lite item?', buttons: ['Отмена / Cancel', 'Удалить / Delete'], defaultId: 0, cancelId: 0 });
      if (result.response === 1) store.removeMedia(id);
    },
    saveEffect: ({ id, effect }) => store.saveEffect(id, effect),
    settings: input => { const result = store.saveSettings(input); theme(); return result; },
    pause: value => { engine.pause(value === true); twitch.lastRewards = 0; if (!test) void twitch.tick(); },
    refundPurchase: key => twitch.refund(key),
    stop: () => engine.stop(),
    test: id => engine.test(id, 10),
    sound: async id => {
      if (!store.effects().some(e => e.id === id)) throw Error('unknownEffect');
      const result = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'ogg', 'flac', 'm4a'] }] });
      if (result.canceled) return null;
      const source = result.filePaths[0], ext = path.extname(source).toLowerCase();
      if (!['.wav', '.mp3', '.ogg', '.flac', '.m4a'].includes(ext) || fs.statSync(source).size > 20 * 1024 * 1024) throw Error('invalidSound');
      const name = randomUUID() + ext;
      atomic(path.join(profile, 'media', name), fs.readFileSync(source));
      return name;
    },
    password: input => {
      if (typeof input !== 'string' || input.length > 500) throw Error('invalidValue');
      if (!safeStorage.isEncryptionAvailable()) throw Error('secureStorage');
      atomic(path.join(profile, 'obs.bin'), safeStorage.encryptString(input));
    },
    checkGuard: async () => {
      if (!store.settings().pcSources.length) throw Error('pcSourceRequired');
      return sourceGuard(store.settings(), secretLoad());
    },
    copyUrl: () => clipboard.writeText(state().overlayUrl),
    login: () => { if (test) throw Error('testOnly'); return auth.start(require('./twitch-client.json').clientId); },
    cancelLogin: () => auth.cancel(),
    openLogin: () => { const url = auth.view().pending?.url; if (url) return shell.openExternal(url); },
    logout: () => { twitch.stop(); engine.stop(); auth.logout(); },
    saveReward: ({ category, reward }) => twitch.save(category, reward),
    publishReward: category => { if (test) throw Error('testOnly'); return twitch.publish(category); },
    deleteReward: async category => {
      if (test) throw Error('testOnly');
      const result = await dialog.showMessageBox(win, { type: 'question', message: 'Удалить награду из Twitch? / Delete this Twitch reward?', buttons: ['Отмена / Cancel', 'Удалить / Delete'], defaultId: 0, cancelId: 0 });
      if (result.response === 1) await twitch.remove(category);
    },
    waitForObs: value => store.setMeta('waitForObs', value !== false),
    obsAuto: value => { if (value && !recovery.config) throw Error('obsSetupRequired'); store.setMeta('obsAutoRecover', value === true); },
    obsSetup: async () => {
      if (test) throw Error('testOnly');
      const file = path.join(app.getPath('appData'), 'obs-studio/plugin_config/obs-websocket/config.json');
      const result = prepareObs(file, {
        running: () => /\"obs64\.exe\"/i.test(require('node:child_process').execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq obs64.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true })),
        backup: raw => privateSave(`obs-before-setup-${Date.now()}.bin`, { file, raw })
      });
      if (!result.prepared) await recovery.configure(result.config);
      privateSave('obs-control.bin', result.config);
      if (result.prepared) recovery.usePrepared(result.config);
      atomic(path.join(profile, 'obs.bin'), safeStorage.encryptString(result.config.password));
      store.saveSettings({ obsPort: result.config.port });
      store.setMeta('obsAutoRecover', true);
    },
    backup: () => { store.backup(); },
    openProfile: () => shell.openPath(profile),
    guide: () => shell.openPath(app.isPackaged ? path.join(path.dirname(app.getPath('exe')), 'README.md') : path.join(__dirname, 'README.md')),
    tray: () => win.hide()
  };
  for (const [name, fn] of Object.entries(actions)) ipcMain.handle('desk:' + name, async (event, input) => {
    if (closing || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== editorUrl) throw Error('untrustedFrame');
    try { return { ok: true, value: await fn(input) }; }
    catch (error) { return { ok: false, error: name === 'obsSetup' ? (/закройте OBS|OBS или его настройки/.test(error.message) ? 'obsCloseFirst' : 'obsSetupFailed') : error.code === 'EACCES' ? 'fileAccess' : error.message }; }
  });
  const effectActions = {
    state: () => server.present(engine.active),
    mediaReady: value => server.present(engine.mediaReady(value?.eventId, value?.seconds)),
    mediaFailed: id => { if (engine.active?.kind === 'fullscreen') return engine.finish(id, 'renderFailed'); },
    ready: id => {
      if (test || engine.active?.eventId !== id || !engine.active.id.endsWith('captcha') || effectWindow.captchaReady) return;
      effectWindow.captchaReady = true;
      effectWindow.show(); effectWindow.moveTop(); effectWindow.focus(); effectWindow.webContents.focus();
      effectWindow.webContents.send('effect:focus');
      captchaInput.start(effectWindow.getNativeWindowHandle(), id);
    },
    progress: value => engine.updateCaptcha(value),
    complete: id => {
      const solved = engine.solveCaptcha(id);
      if (solved) captchaInput.stop(id);
      return solved;
    },
    stop: () => engine.stop(),
    sound: id => {
      if (engine.active?.eventId !== id || !engine.active.sound) return null;
      return fs.readFileSync(path.join(profile, 'media', engine.active.sound));
    }
  };
  for (const [name, fn] of Object.entries(effectActions)) ipcMain.handle('effect:' + name, (event, input) => {
    if (closing || !effectWindow || effectWindow.isDestroyed() || event.sender !== effectWindow.webContents || event.senderFrame !== effectWindow.webContents.mainFrame || event.senderFrame.url !== effectUrl) throw Error('untrustedFrame');
    return fn(input);
  });
  tray = new Tray(path.join(__dirname, 'assets/icon.png'));
  tray.setToolTip('Dudos Desk');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Dudos Desk', click: show },
    { label: 'STOP', click: () => engine.stop() },
    { type: 'separator' },
    { label: 'Exit / Выход / Вийти', click: () => app.quit() }
  ]));
  tray.on('double-click', show);
  if (!test) shortcut = globalShortcut.register('CommandOrControl+Shift+F12', () => engine.stop());
  await win.loadURL(editorUrl); theme(); if (!test && !startTray) win.show();
}).catch(async error => {
  if (store) { try { store.log('startupFailed', { code: error.code || 'startup' }); } catch {} }
  const message = ['EADDRINUSE', 'EACCES'].includes(error.code)
    ? `Порт ${PORT} занят или заблокирован Windows. Закрой вторую копию Dudos Desk и проверь порт. / Port ${PORT} is busy or blocked.`
    : `Не удалось открыть Dudos Desk (${error.message}). Сохранённые данные не заменены. / Saved data was not replaced.`;
  if (!test) await dialog.showMessageBox({ type: 'info', title: 'Dudos Desk', message, buttons: ['OK'] });
  else console.error('Startup failed:', error.message);
  app.quit();
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', event => {
  if (quitReady) return;
  event.preventDefault();
  if (closing) return; closing = true;
  globalShortcut.unregisterAll();
  captchaInput?.stop();
  clearInterval(sourceTimer); recovery?.close(); twitch?.close(); auth?.dispose();
  try { engine?.dispose(); } catch {}
  if (effectWindow && !effectWindow.isDestroyed()) effectWindow.destroy();
  if (frostWindow && !frostWindow.isDestroyed()) frostWindow.destroy();
  server?.close(); tray?.destroy();
  void (controlsInput?.stop() || Promise.resolve()).finally(() => {
    try { store?.close(); } catch {}
    quitReady = true; app.quit();
  });
});
