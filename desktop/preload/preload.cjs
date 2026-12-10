'use strict';
// The whole page-facing surface of the desktop shell. Everything else stays in the main process.
const { contextBridge, ipcRenderer } = require('electron');

// Handlers answer { ok, value } or { ok: false, message }, so the page sees a clean error message.
const call = channel => async () => {
  const reply = await ipcRenderer.invoke(channel);
  if (reply && reply.ok) return reply.value;
  throw new Error(reply && typeof reply.message === 'string' ? reply.message : '桌面客户端没有响应。');
};

contextBridge.exposeInMainWorld('cablesimDesktop', Object.freeze({
  platform: 'win32',
  auth: Object.freeze({
    status: call('desktop:auth:status'),
    login: call('desktop:auth:login'),
    cancelLogin: call('desktop:auth:cancel'),
    logout: call('desktop:auth:logout'),
    getAccessToken: call('desktop:auth:token'),
    onChange(listener) {
      if (typeof listener !== 'function') return () => {};
      const handler = (_event, status) => listener(status);
      ipcRenderer.on('desktop:auth:changed', handler);
      return () => ipcRenderer.removeListener('desktop:auth:changed', handler);
    },
  }),
}));
