const { contextBridge, ipcRenderer } = require('electron');

const server = process.argv.find((a) => a.startsWith('--server='))?.slice(9);
if (server) {
  contextBridge.exposeInMainWorld('whiteRabbit', {
    server,
    add: (text) => ipcRenderer.invoke('add', text), setup: () => ipcRenderer.invoke('setup'), remove: (address) => ipcRenderer.invoke('remove', address),
    open: (address, guildId) => ipcRenderer.invoke('open', address, guildId), report: (data) => ipcRenderer.send('report', data), saveLook: (look) => ipcRenderer.send('look', look), picture: (id, bytes) => ipcRenderer.invoke('picture', id, bytes), order: (change) => ipcRenderer.send('order', change), talkKey: (code) => ipcRenderer.invoke('talk-key', code),
    watch: (action, value) => ipcRenderer.send('watch', action, value),
    canUpdate: process.argv.includes('--can-update'), updateApp: (token) => ipcRenderer.invoke('update', token), autostart: (on) => ipcRenderer.invoke('autostart', on),
    closing: (choice) => ipcRenderer.invoke('closing', choice), speaking: (on) => ipcRenderer.send('speaking', on),
    quiet: (on) => ipcRenderer.send('quiet', on), status: (now) => ipcRenderer.send('status', now), shortcuts: (list) => ipcRenderer.invoke('shortcuts', list), come: () => ipcRenderer.send('come'),
    deck: (action, value) => ipcRenderer.invoke('deck', action, value),
    listen: (fn) => { ipcRenderer.on('event', (_, d) => fn(d)); },
  });
} else if (location.host === 'setup') {
  contextBridge.exposeInMainWorld('setup', {
    choose: (address) => ipcRenderer.invoke('add', address), canGoBack: () => ipcRenderer.invoke('can-go-back'), back: () => ipcRenderer.invoke('back'),
    screens: () => ipcRenderer.invoke('screens'), screen: (id) => ipcRenderer.invoke('screen', id),
  });
}
