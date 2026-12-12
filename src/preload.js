'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlay', {
  onShow: (cb) => ipcRenderer.on('show', (_e, data) => cb(data)),
  resize: (h) => ipcRenderer.send('resize', h),
  close: () => ipcRenderer.send('close'),
  hover: (inside) => ipcRenderer.send('hover', inside),
  open: (url) => ipcRenderer.send('open', url),
});
