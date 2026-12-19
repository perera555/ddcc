import { contextBridge, ipcRenderer } from 'electron'
import type { DdccApi } from '../shared/ipc'

// The only thing the UI can reach: one invoke function. No Node.js, no raw ipcRenderer.
const api: DdccApi = {
  invoke: (channel, request) => ipcRenderer.invoke('ddcc:invoke', channel, request)
}

contextBridge.exposeInMainWorld('ddcc', api)
