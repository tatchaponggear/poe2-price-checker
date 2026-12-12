'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('appApi', {
  state: () => ipcRenderer.invoke('app:state'),
  setMode: (mode) => ipcRenderer.invoke('app:setMode', mode),
  openSettings: (mode) => ipcRenderer.invoke('app:openSettings', mode),
  fbLoad: () => ipcRenderer.invoke('fb:load'),
  fbSave: (cfg) => ipcRenderer.invoke('fb:save', cfg),
  fbRun: () => ipcRenderer.invoke('fb:run'),
  fbShow: () => ipcRenderer.invoke('fb:show'),
  onState: (cb) => ipcRenderer.on('app:state', () => cb()),
  onFbStatus: (cb) => ipcRenderer.on('fb:status', (_e, s) => cb(s)),
});
