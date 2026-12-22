// Setup assistant step 3: is a project ready to run on this computer, and its settings filled in automatically.

export type ReadinessStatus = 'ok' | 'todo' | 'info'

export type ReadinessAction =
  | { kind: 'installRuntime'; runtimeKey: string }
  | { kind: 'createDatabase'; name: string; engine: 'postgresql' | 'mariadb' }
  | { kind: 'installMaria' }
  | { kind: 'startMaria' }
  | { kind: 'settings' }
  | { kind: 'appPanel'; appId: string }

export interface ReadinessCheck {
  key: string
  label: string
  status: ReadinessStatus
  detail: string
  action: ReadinessAction | null
}

/** Where a setting the project expects gets its value when DDCC starts the app. Values are never shown. */
export type SettingSource = 'database' | 'ddcc' | 'generated' | 'entered' | 'projectFile' | 'missing'

export interface SettingRow {
  key: string
  source: SettingSource
  /** DDCC can make a random value for it (secret keys) */
  canGenerate: boolean
}

export interface ProjectReadiness {
  ready: boolean
  checks: ReadinessCheck[]
  /** settings the project lists in .env.example, and anything entered in DDCC */
  settings: SettingRow[]
  /** the apps are given the database settings (DATABASE_URL, PG…, DB_…) when DDCC starts them */
  useDatabase: boolean
  database: { id: string; label: string; name: string; kind: 'LOCAL' | 'EXTERNAL'; engine: string } | null
  /** the project has its own .env file(s) (never opened by DDCC) */
  envFiles: string[]
  /** names DDCC gives the apps from the database */
  databaseKeys: string[]
}

export interface SaveRunSettingsRequest {
  projectId: string
  useDatabase?: boolean
  /** values to store (encrypted); null removes a value */
  values?: Record<string, string | null>
  /** make random values for these secret keys */
  generate?: string[]
}

export interface AutoFillResult {
  generated: string[]
  useDatabase: boolean
  stillMissing: string[]
}
