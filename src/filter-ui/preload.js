'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('filterApi', {
  load: () => ipcRenderer.invoke('filter:load'),
  preview: (cfg) => ipcRenderer.invoke('filter:preview', cfg),
  save: (cfg) => ipcRenderer.invoke('filter:save', cfg),
  run: () => ipcRenderer.invoke('filter:run'),
  sounds: () => ipcRenderer.invoke('filter:sounds'),
  pickDir: () => ipcRenderer.invoke('filter:pickDir'),
  openDir: () => ipcRenderer.invoke('filter:openDir'),
  onData: (cb) => ipcRenderer.on('filter:data', () => cb()),
  onStatus: (cb) => ipcRenderer.on('filter:status', (_e, s) => cb(s)),
});
