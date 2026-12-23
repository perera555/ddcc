import { githubToken } from '../hosting/hosting'

/**
 * Git sign-in with a saved GitHub connection. The token goes to Git only through environment variables
 * (GIT_CONFIG_COUNT / GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n) as an HTTP header that Git sends only to
 * https://github.com/ – never on the command line, never into the repository's settings, never to another host.
 */

let testBase: string | null = null
/** Smoke tests only: the address that stands in for https://github.com. */
export function setGitHubTestBase(base: string | null): void {
  if (process.env['DDCC_SMOKE_TEST'] !== '1') throw new Error('Only available in the smoke test.')
  testBase = base
}

export const githubBase = (): string => testBase ?? 'https://github.com'

export interface GitAuth {
  env: Record<string, string>
  /** to mask the token if Git ever echoes it */
  secret: string
}

export async function githubAuth(connectionId: unknown): Promise<GitAuth | { error: string }> {
  const t = await githubToken(connectionId)
  if ('error' in t) return t
  const basic = Buffer.from(`x-access-token:${t.token}`, 'utf8').toString('base64')
  return {
    env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `http.${githubBase()}/.extraheader`, GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}` },
    secret: t.token
  }
}

/** Removes a token (plain or in the header form) from text Git printed. */
export function maskToken(text: string, auth: GitAuth | null): string {
  if (!auth) return text
  const basic = Buffer.from(`x-access-token:${auth.secret}`, 'utf8').toString('base64')
  return text.split(auth.secret).join('…').split(basic).join('…')
}
