const { contextBridge, ipcRenderer } = require('electron');
const names = ['state', 'saveEffect', 'settings', 'pause', 'stop', 'test', 'sound', 'password', 'checkGuard', 'copyUrl', 'backup', 'openProfile', 'guide', 'tray', 'login', 'cancelLogin', 'openLogin', 'logout', 'saveReward', 'publishReward', 'deleteReward', 'waitForObs', 'obsAuto', 'obsSetup', 'refundPurchase'];
names.push('taskbarStatus', 'taskbarPin');
names.push('addMedia', 'removeMedia');
contextBridge.exposeInMainWorld('desk', Object.fromEntries(names.map(name => [name, input => ipcRenderer.invoke('desk:' + name, input)])));
// Use native visibility: a never-shown Electron page can still report "visible".
contextBridge.exposeInMainWorld('onDeskPanel', handler => {
  ipcRenderer.on('desk:panel', (_, visible) => handler(visible));
});
