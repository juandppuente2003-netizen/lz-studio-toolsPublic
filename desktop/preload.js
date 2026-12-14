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
  site: {
    onDownload: (fn) => ipcRenderer.on('site:download', (_e, d) => fn(d)),
    readDownload: (p) => ipcRenderer.invoke('site:readDownload', p),
    showFile: (p) => ipcRenderer.invoke('site:showFile', p),

  },
  web: {
    get: () => ipcRenderer.invoke('web:get'),
    check: () => ipcRenderer.invoke('web:check'),
    onStatus: (fn) => ipcRenderer.on('web:status', (_e, s) => fn(s)),
  },
  update: {
    check: () => ipcRenderer.invoke('update:check'),
    get: () => ipcRenderer.invoke('update:get'),
    install: () => ipcRenderer.invoke('update:install'),
    onStatus: (fn) => ipcRenderer.on('update:status', (_e, s) => fn(s)),
  },
  app: {
    onBeforeClose: (fn) => ipcRenderer.on('app:before-close', () => fn()),
    close: () => ipcRenderer.invoke('app:close'),
    version: () => ipcRenderer.invoke('app:version'),
  },
});
