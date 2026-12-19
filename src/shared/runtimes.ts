// Runtime detection: which tools are installed on this computer. Read-only.

export interface RuntimeInfo {
  key: string
  label: string
  /** What DDCC or projects use it for. */
  purpose: string
  found: boolean
  version: string | null
  /** Full path of the program that answered. */
  path: string | null
  /** Plain explanation, e.g. "Only the Microsoft Store shortcut is present". */
  note: string | null
}

export interface BundledRuntime {
  label: string
  version: string
  note: string
}

export interface RuntimeReport {
  checkedAt: string
  /** Shipped inside DDCC: nothing to install. */
  bundled: BundledRuntime[]
  runtimes: RuntimeInfo[]
}
