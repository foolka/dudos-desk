const { contextBridge, ipcRenderer } = require('electron');

// The passive layer can only receive display state, never send input.
contextBridge.exposeInMainWorld('frostDesktop', {
  subscribe: render => { ipcRenderer.on('frost:state', (_, layers) => render(layers)); }
});
