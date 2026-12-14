'use strict';
const {contextBridge, ipcRenderer, webUtils} = require('electron');

contextBridge.exposeInMainWorld('lz', {
  k40: {
    request: (route, body) => ipcRenderer.invoke('k40:request', route, body),
    info: () => ipcRenderer.invoke('k40:info'),
    start: () => ipcRenderer.invoke('k40:start'),
    download: () => ipcRenderer.invoke('k40:download'),
  },
  files: {
    openDesigns: () => ipcRenderer.invoke('file:openSvg'),
    readDropped: (files) => ipcRenderer.invoke('file:readPaths', [...files].map((f) => webUtils.getPathForFile(f))),
    openProject: () => ipcRenderer.invoke('file:openProject'),
    saveProject: (text, current, saveAs) => ipcRenderer.invoke('file:saveProject', text, current, saveAs),
    exportSvg: (text, name) => ipcRenderer.invoke('file:exportSvg', text, name),
  },
  session: {
    save: (text) => ipcRenderer.invoke('session:save', text),
    load: () => ipcRenderer.invoke('session:load'),
  },
  app: {
    onBeforeClose: (fn) => ipcRenderer.on('app:before-close', () => fn()),
    close: () => ipcRenderer.invoke('app:close'),
    version: () => ipcRenderer.invoke('app:version'),
  },
});
