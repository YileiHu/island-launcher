const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("islandLauncher", {
  shell: true,
  choosePath: kind => ipcRenderer.invoke("paths:choose",kind),
  openShowcase: () => ipcRenderer.invoke("showcase:open"),
});
