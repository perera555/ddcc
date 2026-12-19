import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { ALLOWED_DURING_PASSWORD_CHANGE, IPC_ACCESS, type IpcChannel, type IpcContract, type IpcResult } from '../../shared/ipc'
import { getActor, type Actor } from '../auth/auth-service'
import { moduleDenied } from '../users/entitlements'

export interface RequestContext {
  /** Signed-in account for the calling window, or null. */
  actor: Actor | null
  windowId: number
  event: IpcMainInvokeEvent
}

type Handler<C extends IpcChannel> = (
  request: IpcContract[C]['request'],
  ctx: RequestContext
) => Promise<IpcContract[C]['response']> | IpcContract[C]['response']

const handlers = new Map<IpcChannel, Handler<IpcChannel>>()

export function handle<C extends IpcChannel>(channel: C, handler: Handler<C>): void {
  handlers.set(channel, handler as unknown as Handler<IpcChannel>)
}

/**
 * Single entry point for all UI requests.
 * Permission checks happen HERE, in the backend, for every request — hiding a button in the UI is never relied on.
 */
export function registerIpcRouter(isTrustedSender: (event: IpcMainInvokeEvent) => boolean): void {
  ipcMain.handle('ddcc:invoke', async (event, channel: unknown, request: unknown): Promise<IpcResult<unknown>> => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Untrusted sender' }
    if (typeof channel !== 'string' || !Object.hasOwn(IPC_ACCESS, channel)) {
      return { ok: false, error: 'Unknown channel' }
    }
    const handler = handlers.get(channel as IpcChannel)
    if (!handler) return { ok: false, error: 'Channel not implemented' }

    try {
      const access = IPC_ACCESS[channel as IpcChannel]
      const windowId = event.sender.id
      const actor = await getActor(windowId).catch(() => null)
      if (access !== 'public' && !actor) return { ok: false, error: 'Please sign in first.' }
      if (access === 'admin' && actor && actor.role !== 'OWNER' && actor.role !== 'ADMIN') {
        return { ok: false, error: 'Administrator access is required.' }
      }
      if (
        access !== 'public' &&
        actor?.mustChangePassword &&
        !ALLOWED_DURING_PASSWORD_CHANGE.includes(channel as IpcChannel)
      ) {
        return { ok: false, error: 'You must change your password first.' }
      }
      if (typeof access === 'object' && actor) {
        const denied = await moduleDenied(actor, access.module)
        if (denied) return { ok: false, error: denied }
      }
      return { ok: true, data: await handler(request as never, { actor, windowId, event }) }
    } catch (err) {
      console.error(`[ipc] ${channel} failed`, err)
      return { ok: false, error: err instanceof Error ? err.message : 'Unexpected error' }
    }
  })
}
