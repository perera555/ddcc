import type { IpcChannel, IpcContract, IpcResult } from '../../../shared/ipc'

/** Re-send after this long without a reply (a reply can get lost on a slow cold start). */
const RESEND_AFTER_MS = [5000, 10000]
/** Slow computers can take a while (e.g. checking runtimes); only give up after this long. */
const GIVE_UP_MS = 60000
/**
 * Re-sending is only for the cold start (before the backend has answered anything). After that a request
 * is never sent twice, so an action such as "Back up now" or "Approve" cannot run twice on a slow reply.
 */
let backendAnswered = false

/**
 * Calls the DDCC backend and waits up to a minute for the answer, so a slow answer is not turned into an
 * error. During the cold start only, a request without a reply is sent again (whichever answers first wins).
 */
export async function callBackend<C extends IpcChannel>(
  channel: C,
  request?: IpcContract[C]['request']
): Promise<IpcResult<IpcContract[C]['response']>> {
  return new Promise((resolve) => {
    let done = false
    const timers: ReturnType<typeof setTimeout>[] = []
    const finish = (reply: IpcResult<IpcContract[C]['response']>): void => {
      if (done) return
      done = true
      timers.forEach(clearTimeout)
      resolve(reply)
    }
    const send = (): void => {
      window.ddcc.invoke(channel, request).then((reply) => {
        backendAnswered = true
        finish(reply)
      }, (err: unknown) => finish({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    }
    send()
    for (const [i, ms] of RESEND_AFTER_MS.entries()) {
      timers.push(
        setTimeout(() => {
          if (backendAnswered) return
          console.warn(`[backend] no reply from ${channel} after ${ms / 1000} s (sending again, attempt ${i + 2})`)
          send()
        }, ms)
      )
    }
    timers.push(setTimeout(() => finish({ ok: false, error: 'The DDCC backend did not respond. Please restart DDCC.' }), GIVE_UP_MS))
  })
}
