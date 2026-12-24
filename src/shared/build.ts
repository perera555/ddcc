/** Phase 10: Build centre – what each app can be packaged as on this computer, and what is missing. */

export type BuildTargetKey = 'web' | 'pwa' | 'win-exe' | 'win-msi' | 'win-portable' | 'mac-app' | 'mac-dmg' | 'mac-pkg' | 'android-apk' | 'android-aab' | 'ios-ipa'
export type BuildGroup = 'Web' | 'Windows' | 'macOS' | 'Android' | 'iOS'
/** ready = can be built here now; setup = possible here after installing/approving something; changes = the app needs changes first; elsewhere = needs another computer or service; no = not for this app */
export type BuildFit = 'ready' | 'setup' | 'changes' | 'elsewhere' | 'no'

export const BUILD_TARGETS: Array<{ key: BuildTargetKey; group: BuildGroup; label: string }> = [
  { key: 'web', group: 'Web', label: 'Production build' },
  { key: 'pwa', group: 'Web', label: 'PWA (installable web app)' },
  { key: 'win-exe', group: 'Windows', label: 'EXE installer' },
  { key: 'win-msi', group: 'Windows', label: 'MSI installer' },
  { key: 'win-portable', group: 'Windows', label: 'Portable EXE' },
  { key: 'mac-app', group: 'macOS', label: 'APP' },
  { key: 'mac-dmg', group: 'macOS', label: 'DMG' },
  { key: 'mac-pkg', group: 'macOS', label: 'PKG' },
  { key: 'android-apk', group: 'Android', label: 'APK' },
  { key: 'android-aab', group: 'Android', label: 'AAB (Play Store)' },
  { key: 'ios-ipa', group: 'iOS', label: 'IPA' }
]

export interface BuildTargetFit {
  key: BuildTargetKey
  fit: BuildFit
  /** how it would be built (tool / script) */
  how: string
  /** what is missing or must be done first (installs, certificates, signing, another computer …) */
  needs: string[]
}

export interface AppBuildPlan {
  appId: string
  name: string
  /** what DDCC recognised: Electron (electron-builder), Tauri, Capacitor, React Native, Expo, Flutter, web framework … */
  stack: string[]
  /** the app's build script and whether running its scripts is approved */
  buildScript: string | null
  scriptsApproved: boolean
  targets: BuildTargetFit[]
}

export interface ProjectBuildPlan {
  projectId: string
  /** build tools found on this computer (looked up, never run) */
  tools: Record<'node' | 'java' | 'androidSdk' | 'rust' | 'flutter' | 'wix', string | null>
  apps: AppBuildPlan[]
}

// ---- Phase 10 step 2: builds ----

export interface BuildArtifact {
  name: string
  kind: string
  bytes: number
  /** where it was in the app folder */
  from: string
}

export interface BuildRow {
  id: string
  appId: string
  command: string
  state: 'running' | 'succeeded' | 'failed' | 'stopped' | 'unknown'
  exitCode: number | null
  log: string | null
  /** DDCC's copy: builds/<project>/<app>/<time> */
  outputPath: string | null
  artifacts: BuildArtifact[]
  bytes: number
  message: string | null
  startedAt: string
  finishedAt: string | null
}
