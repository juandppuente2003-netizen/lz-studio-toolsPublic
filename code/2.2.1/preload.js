'use strict';
const {contextBridge, ipcRenderer, webUtils} = require('electron');

contextBridge.exposeInMainWorld('lz', {
  k40: {
    request: (route, body) => ipcRenderer.invoke('k40:request', route, body),
    info: () => ipcRenderer.invoke('k40:info'),
    start: () => ipcRenderer.invoke('k40:start'),
    download: () => ipcRenderer.invoke('k40:download'),
    ensure: () => ipcRenderer.invoke('k40:ensure'),
    getPython: () => ipcRenderer.invoke('k40:python'),
    onPrep: (fn) => { const h = (_e, t) => fn(t); ipcRenderer.on('k40:prep', h); return () => ipcRenderer.removeListener('k40:prep', h); },
  },
  // Fibra (EZCAD2): abrir su ventana, volver a la K40 y leer la configuración de EZCAD2.
  fiber: {
    open: () => ipcRenderer.invoke('fiber:open'),
    focusK40: () => ipcRenderer.invoke('fiber:focusK40'),
    pickConfig: () => ipcRenderer.invoke('fiber:pickConfig'),
    pickCor: () => ipcRenderer.invoke('fiber:pickCor'),
  },
  files: {
    openDesigns: () => ipcRenderer.invoke('file:openSvg'),
    readDropped: (files) => ipcRenderer.invoke('file:readPaths', [...files].map((f) => webUtils.getPathForFile(f))),
    openProject: () => ipcRenderer.invoke('file:openProject'),
    saveProject: (text, current, saveAs) => ipcRenderer.invoke('file:saveProject', text, current, saveAs),
    exportSvg: (text, name) => ipcRenderer.invoke('file:exportSvg', text, name),
    reread: (p) => ipcRenderer.invoke('file:readPaths', [p]),
  },
  prefs: {
    save: (text) => ipcRenderer.invoke('prefs:save', text),
    load: () => ipcRenderer.invoke('prefs:load'),
  },
  session: {
    save: (text) => ipcRenderer.invoke('session:save', text),
    load: () => ipcRenderer.invoke('session:load'),
  },
  orders: {
    load: () => ipcRenderer.invoke('orders:load'),
    save: (list) => ipcRenderer.invoke('orders:save', list),
    saveProject: (id, text) => ipcRenderer.invoke('orders:saveProject', id, text),
    readProject: (id) => ipcRenderer.invoke('orders:readProject', id),
  },
  remote: {
    config: (cfg) => ipcRenderer.invoke('remote:config', cfg),
    push: (st) => ipcRenderer.send('remote:state', st),
    reply: (id, r) => ipcRenderer.send('remote:reply', id, r),
    onCmd: (fn) => ipcRenderer.on('remote:cmd', (_e, id, cmd) => fn(id, cmd)),
  },
  recent: {
    list: () => ipcRenderer.invoke('recent:list'),
    add: (entry) => ipcRenderer.invoke('recent:add', entry),
    open: (p) => ipcRenderer.invoke('recent:open', p),
    remove: (p) => ipcRenderer.invoke('recent:remove', p),
  },
  log: {
    write: (level, msg) => ipcRenderer.send('log:write', level, msg),
    show: () => ipcRenderer.invoke('log:show'),
  },
  backup: {
    save: (text, kind) => ipcRenderer.invoke('backup:save', text, kind),
    open: (kind) => ipcRenderer.invoke('backup:open', kind),
  },
  resume: {
    save: (text) => ipcRenderer.invoke('resume:save', text),
    state: (st) => ipcRenderer.invoke('resume:state', st),
    load: () => ipcRenderer.invoke('resume:load'),
    clear: () => ipcRenderer.invoke('resume:clear'),
  },
  studio: {
    saveFile: (data, name, filters, current) => ipcRenderer.invoke('studio:saveFile', data, name, filters, current),
    saveMany: (files) => ipcRenderer.invoke('studio:saveMany', files),
    open: (filters, multi) => ipcRenderer.invoke('studio:open', filters, multi),
    autosave: (text) => ipcRenderer.invoke('studio:autosave', text),
    loadAutosave: () => ipcRenderer.invoke('studio:loadAutosave'),
    pdf: (svg, w, h) => ipcRenderer.invoke('studio:pdf', svg, w, h),
  },
  fonts: {
    list: () => ipcRenderer.invoke('fonts:list'),
    read: (file) => ipcRenderer.invoke('fonts:read', file),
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
    onEmergency: (fn) => ipcRenderer.on('app:emergency', () => fn()),
    close: () => ipcRenderer.invoke('app:close'),
    version: () => ipcRenderer.invoke('app:version'),
  },
});
