import type { IpcChannel, IpcContract, IpcResult } from '../../../shared/ipc'

const TIMEOUT_MS = 5000
const ATTEMPTS = 3

/** Calls the DDCC backend; re-sends if no reply arrives in time (slow cold starts). */
export async function callBackend<C extends IpcChannel>(
  channel: C,
  request?: IpcContract[C]['request']
): Promise<IpcResult<IpcContract[C]['response']>> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const reply = await Promise.race([
      window.ddcc.invoke(channel, request),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), TIMEOUT_MS))
    ])
    if (reply) return reply
    console.warn(`[backend] no reply from ${channel} (attempt ${attempt}/${ATTEMPTS})`)
  }
  return { ok: false, error: 'The DDCC backend did not respond. Please restart DDCC.' }
}
