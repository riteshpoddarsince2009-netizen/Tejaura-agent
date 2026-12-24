const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tejaura', {
  status: () => ipcRenderer.invoke('companion:status'),
  pair: (input) => ipcRenderer.invoke('companion:pair', input),
  refresh: () => ipcRenderer.invoke('companion:refresh'),
  stop: (reason) => ipcRenderer.invoke('companion:stop', reason),
  speak: (text) => ipcRenderer.invoke('companion:speak', text),
  transcribe: (input) => ipcRenderer.invoke('companion:transcribe', input),
  quit: () => ipcRenderer.invoke('companion:quit'),
  onStatus: (callback) => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('companion:status', listener);
    return () => ipcRenderer.removeListener('companion:status', listener);
  },
});
