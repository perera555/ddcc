/// <reference types="vite/client" />
import type { DdccApi } from '../../shared/ipc'

declare global {
  interface Window {
    ddcc: DdccApi
  }
}
