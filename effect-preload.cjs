const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('dudosEffect', {
  passive: process.argv.includes('--dudos-passive'),
  onScene: handler => ipcRenderer.on('effect:scene', async (_, scene) => {
    await handler(scene);
    ipcRenderer.send('effect:painted', scene.serial);
  }),
  state: () => ipcRenderer.invoke('effect:state'),
  ready: id => ipcRenderer.invoke('effect:ready', id),
  mediaReady: value => ipcRenderer.invoke('effect:mediaReady', value),
  mediaFailed: id => ipcRenderer.invoke('effect:mediaFailed', id),
  onFocus: handler => ipcRenderer.on('effect:focus', () => handler()),
  progress: value => ipcRenderer.invoke('effect:progress', value),
  complete: id => ipcRenderer.invoke('effect:complete', id),
  stop: () => ipcRenderer.invoke('effect:stop'),
  sound: id => ipcRenderer.invoke('effect:sound', id),
  onState: handler => ipcRenderer.on('effect:state', (_, value) => handler(value))
});
