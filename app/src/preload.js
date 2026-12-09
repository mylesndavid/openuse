'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (fn) => {
  const handler = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('ou', {
  state: () => ipcRenderer.invoke('state'),
  checkUpdates: () => ipcRenderer.invoke('check-updates'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  setEnabled: (on, minutes) => ipcRenderer.invoke('set-enabled', on, minutes),
  setCapability: (name, on) => ipcRenderer.invoke('set-capability', name, on),
  setOverlay: (on) => ipcRenderer.invoke('set-overlay', on),
  rename: (name) => ipcRenderer.invoke('rename', name),
  createToken: (body) => ipcRenderer.invoke('create-token', body),
  revokeToken: (id) => ipcRenderer.invoke('revoke-token', id),
  disableDevice: (id) => ipcRenderer.invoke('disable-device', id),
  forgetDevice: (id) => ipcRenderer.invoke('forget-device', id),
  permissions: (which) => ipcRenderer.invoke('permissions', which),
  setServer: (s) => ipcRenderer.invoke('set-server', s),
  ownerKey: () => ipcRenderer.invoke('owner-key'),
  copy: (text) => ipcRenderer.invoke('copy', text),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  testDesktop: () => ipcRenderer.invoke('test-desktop'),
  dragApp: () => ipcRenderer.invoke('drag-app'),
  closeDragHelper: () => ipcRenderer.invoke('close-drag-helper'),
  setOwnCursor: (on) => ipcRenderer.invoke('set-own-cursor', on),
  createInvite: (body) => ipcRenderer.invoke('create-invite', body),
  finishOnboarding: () => ipcRenderer.invoke('finish-onboarding'),
  context: () => ipcRenderer.invoke('context'),
  contextConnect: () => ipcRenderer.invoke('context-connect'),
  contextShare: (on) => ipcRenderer.invoke('context-share', on),
  restart: () => ipcRenderer.invoke('restart-app'),
  onState: on('state'),
  onPermGranted: on('perm-granted'),
  onLocalActivity: on('activity:local'),
});
