// Shared IPC contract between the main process (backend) and the UI.
// Every channel the UI may call is listed here; anything else is rejected.
import type { AccountInput, FieldErrors } from './validation'

export interface AppInfo {
  name: string
  version: string
  platform: string
  arch: string
  electron: string
  node: string
  chrome: string
}

export type DbState = 'stopped' | 'initialising' | 'starting' | 'running' | 'stopping' | 'error'

export interface DbStatus {
  state: DbState
  port: number | null
  version: string | null
  /** Only 127.0.0.1 is ever allowed. Reported so the UI can show it. */
  listenAddress: string | null
  /** Name of the newest applied migration (database structure version). */
  schemaVersion: string | null
  error: string | null
}

export interface SetupStatus {
  dbReady: boolean
  /** True until the Owner account exists. */
  needsSetup: boolean
}

export type SetupResult = { ok: true } | { ok: false; error: string; fieldErrors?: FieldErrors }

export type UserRole = 'OWNER' | 'ADMIN' | 'USER'
export type LoginMode = 'admin' | 'user'

export interface CurrentUser {
  id: string
  fullName: string
  username: string
  email: string
  role: UserRole
  accessType: 'FREE' | 'PAID'
}

export interface LoginRequest {
  mode: LoginMode
  /** Username or email. */
  login: string
  password: string
}

export type LoginResult = { ok: true; user: CurrentUser } | { ok: false; error: string }

export type AccountStatus = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'DISABLED'

export interface UserRow {
  id: string
  fullName: string
  email: string
  username: string
  role: UserRole
  accessType: 'FREE' | 'PAID'
  status: AccountStatus
  planName: string | null
  createdAt: string
  lastLoginAt: string | null
  accessExpiresAt: string | null
  /** False when the signed-in administrator is not allowed to change this account. */
  canManage: boolean
}

export interface SetStatusRequest {
  userId: string
  status: Exclude<AccountStatus, 'PENDING'>
}

export interface SetAccessRequest {
  userId: string
  accessType: 'FREE' | 'PAID'
}

export type ActionResult = { ok: true } | { ok: false; error: string }

/** Who may call a channel. Checked in the backend on every request. */
export type Access = 'public' | 'signedIn' | 'admin'

export interface IpcContract {
  'app:getInfo': { request: void; response: AppInfo }
  'db:status': { request: void; response: DbStatus }
  'db:start': { request: void; response: DbStatus }
  'db:stop': { request: void; response: DbStatus }
  'setup:status': { request: void; response: SetupStatus }
  'setup:createOwner': { request: AccountInput; response: SetupResult }
  'auth:me': { request: void; response: CurrentUser | null }
  'auth:login': { request: LoginRequest; response: LoginResult }
  'auth:logout': { request: void; response: true }
  'auth:register': { request: AccountInput; response: SetupResult }
  'users:list': { request: void; response: UserRow[] }
  'users:setStatus': { request: SetStatusRequest; response: ActionResult }
  'users:setAccess': { request: SetAccessRequest; response: ActionResult }
}

export type IpcChannel = keyof IpcContract

/** Every channel and who may call it. A channel missing here cannot be called at all. */
export const IPC_ACCESS: Readonly<Record<IpcChannel, Access>> = {
  'app:getInfo': 'public',
  'db:status': 'public',
  'db:start': 'admin',
  'db:stop': 'admin',
  'setup:status': 'public',
  'setup:createOwner': 'public', // only works while no Owner exists (checked in the backend)
  'auth:me': 'public',
  'auth:login': 'public',
  'auth:logout': 'public',
  'auth:register': 'public',
  'users:list': 'admin',
  'users:setStatus': 'admin',
  'users:setAccess': 'admin'
}

export const IPC_CHANNELS = Object.keys(IPC_ACCESS) as IpcChannel[]

/** Result envelope: errors are returned as data, never thrown across the bridge. */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

export interface DdccApi {
  invoke<C extends IpcChannel>(
    channel: C,
    request?: IpcContract[C]['request']
  ): Promise<IpcResult<IpcContract[C]['response']>>
}
