import { homedir } from 'node:os'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { BUILD_TARGETS, type AppBuildPlan, type BuildTargetFit, type BuildTargetKey, type ProjectBuildPlan } from '../../shared/build'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { deployKindOf } from '../deploy/planner'

/**
 * Phase 10 step 1: before anything is built, what each app can be packaged as on THIS computer and what is missing.
 * Read-only: reads the app's files and looks for tools in PATH / the usual folders – nothing is run.
 * Honest about limits: Apple packages need a Mac (and Apple signing); store builds need signing keys.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'

function readJson(path: string): Record<string, any> | null {
  try {
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8').slice(0, 2_000_000)) as Record<string, any>) : null
  } catch {
    return null
  }
}
const read = (path: string): string => {
  try {
    return existsSync(path) ? readFileSync(path, 'utf8').slice(0, 200_000) : ''
  } catch {
    return ''
  }
}

/** A program in PATH (looked up only). */
function inPath(names: string[]): string | null {
  for (const dir of (process.env['PATH'] ?? '').split(delimiter)) {
    if (!dir) continue
    for (const n of names) if (existsSync(join(dir, n))) return join(dir, n)
  }
  return null
}

let toolCache: { at: number; tools: ProjectBuildPlan['tools'] } | null = null
export function buildTools(): ProjectBuildPlan['tools'] {
  if (toolCache && Date.now() - toolCache.at < 60000) return toolCache.tools
  const env = process.env
  const local = env['LOCALAPPDATA'] ?? ''
  const home = homedir()
  const exe = (n: string): string => (process.platform === 'win32' ? `${n}.exe` : n)
  // Android Studio's default SDK folder: Windows %LOCALAPPDATA%\Android\Sdk, Mac ~/Library/Android/sdk, Linux ~/Android/Sdk.
  const sdk = [env['ANDROID_HOME'], env['ANDROID_SDK_ROOT'], local && join(local, 'Android', 'Sdk'), join(home, 'Library', 'Android', 'sdk'), join(home, 'Android', 'Sdk')].find((p) => p && existsSync(join(p, 'platform-tools'))) ?? null
  const javaHome = env['JAVA_HOME'] && existsSync(join(env['JAVA_HOME'], 'bin', exe('java'))) ? join(env['JAVA_HOME'], 'bin', exe('java')) : null
  const wixDirs = ['C:\\Program Files (x86)', 'C:\\Program Files'].flatMap((p) => {
    try {
      return readdirSync(p).filter((d) => /^WiX Toolset/i.test(d)).map((d) => join(p, d))
    } catch {
      return []
    }
  })
  const tools = {
    node: process.execPath ? 'bundled with DDCC' : null,
    java: javaHome ?? inPath(['java.exe', 'java']),
    androidSdk: sdk,
    rust: inPath(['cargo.exe', 'cargo']) ?? (existsSync(join(home, '.cargo', 'bin', exe('cargo'))) ? join(home, '.cargo', 'bin', exe('cargo')) : null),
    flutter: inPath(['flutter.bat', 'flutter']),
    wix: inPath(['candle.exe', 'wix.exe']) ?? wixDirs[0] ?? null
  }
  toolCache = { at: Date.now(), tools }
  return tools
}

const MAC = 'Needs a Mac: macOS apps are built with Apple tools on macOS (Windows cannot produce them).'
const MAC_SIGN = 'To open without warnings on other Macs: an Apple Developer ID (paid Apple Developer Program) for signing and notarisation.'
const IOS = 'Needs a Mac with Xcode, and an Apple Developer Program membership (paid) to sign and install on devices or publish. Windows alone cannot produce a signed IPA.'

/** What one app can be packaged as. */
export function appBuildPlan(app: { id: string; name: string; path: string; framework: string | null; buildScript: string | null; commandsApproved: boolean }, tools: ProjectBuildPlan['tools']): AppBuildPlan {
  const dir = app.path
  const pkg = readJson(join(dir, 'package.json'))
  const deps: Record<string, string> = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) }
  const has = (n: string): boolean => n in deps
  const scripts: Record<string, string> = pkg?.scripts ?? {}
  const scriptWith = (re: RegExp): string | null => Object.keys(scripts).find((k) => re.test(String(scripts[k]))) ?? null
  const stack: string[] = []
  const fits = new Map<BuildTargetKey, BuildTargetFit>()
  const set = (key: BuildTargetKey, fit: BuildTargetFit['fit'], how: string, needs: string[] = []): void => {
    const old = fits.get(key)
    const rank = { ready: 4, setup: 3, changes: 2, elsewhere: 1, no: 0 }
    if (!old || rank[fit] > rank[old.fit]) fits.set(key, { key, fit, how, needs })
  }
  const approve = app.commandsApproved ? [] : ['Approve running this app\u2019s scripts (Details › Apps) first.']

  // ---- Web ----
  const kind = deployKindOf(dir, app.framework)
  if (kind.kind !== 'not-web') {
    if (app.buildScript) set('web', approve.length ? 'setup' : 'ready', `npm run ${app.buildScript}${kind.outputDir && kind.outputDir !== '.' ? ` → ${kind.outputDir}` : ''}`, approve)
    else if (kind.kind === 'static') set('web', 'ready', 'Plain files: nothing to build, the folder is the site.')
    else set('web', 'changes', 'No build script found.', ['Add a "build" script to package.json (e.g. vite build).'])
    stack.push(app.framework ?? 'web')
    const manifest = ['public/manifest.json', 'public/manifest.webmanifest', 'public/site.webmanifest', 'static/manifest.json', 'manifest.json', 'src/manifest.json'].find((f) => existsSync(join(dir, f)))
    const pwaPlugin = ['vite-plugin-pwa', 'next-pwa', '@ducanh2912/next-pwa', '@angular/service-worker', '@vite-pwa/sveltekit', '@vite-pwa/nuxt', 'workbox-webpack-plugin', 'serwist', '@serwist/next'].find(has)
    const sw = ['public/sw.js', 'public/service-worker.js', 'src/service-worker.js', 'src/service-worker.ts', 'src/sw.js', 'src/sw.ts'].find((f) => existsSync(join(dir, f)))
    if (pwaPlugin || (manifest && sw)) set('pwa', fits.get('web')?.fit === 'ready' ? 'ready' : 'setup', `Installable web app (${pwaPlugin ?? `${manifest} + ${sw}`}); built with the production build. Browsers install it only over https.`, fits.get('web')?.needs ?? [])
    else set('pwa', 'changes', 'Not a PWA yet.', [`Add a web app manifest${manifest ? ' (found: ' + manifest + ')' : ''} and a service worker – e.g. the vite-plugin-pwa or next-pwa package. Browsers install PWAs only over https.`])
  }

  // ---- Desktop: Electron ----
  if (has('electron')) {
    stack.push('Electron')
    const eb = has('electron-builder')
    const forge = has('@electron-forge/cli')
    const ebCfg = pkg?.build ?? readJson(join(dir, 'electron-builder.json')) ?? (read(join(dir, 'electron-builder.yml')) ? { yml: read(join(dir, 'electron-builder.yml')) } : null)
    const winTargets = JSON.stringify(ebCfg ?? {}).toLowerCase()
    const script = scriptWith(/electron-builder|electron-forge (make|package)/)
    const run = script ? `npm run ${script}` : null
    if (eb) {
      stack.push('electron-builder')
      const need = [...approve, ...(script ? [] : ['Add a script that runs electron-builder (e.g. "dist": "electron-builder --win").'])]
      const fit = need.length ? (script ? 'setup' : 'changes') : 'ready'
      set('win-exe', fit, `${run ?? 'electron-builder'} (NSIS installer)`, [...need, 'Optional: a code-signing certificate (paid) – unsigned installers show "unknown publisher".'])
      set('win-portable', winTargets.includes('portable') ? fit : 'changes', `${run ?? 'electron-builder'} with the "portable" target`, winTargets.includes('portable') ? need : [...need, 'Add "portable" to the Windows targets of the electron-builder settings.'])
      set('win-msi', winTargets.includes('msi') ? fit : 'changes', `${run ?? 'electron-builder'} with the "msi" target (electron-builder fetches WiX itself)`, winTargets.includes('msi') ? need : [...need, 'Add "msi" to the Windows targets of the electron-builder settings.'])
    } else if (forge) {
      stack.push('Electron Forge')
      const need = [...approve, ...(script ? [] : ['Add a script that runs "electron-forge make".'])]
      set('win-exe', has('@electron-forge/maker-squirrel') ? (need.length ? 'setup' : 'ready') : 'changes', `${run ?? 'electron-forge make'} (Squirrel installer)`, has('@electron-forge/maker-squirrel') ? need : [...need, 'Add @electron-forge/maker-squirrel.'])
      set('win-msi', has('@electron-forge/maker-wix') ? (tools.wix ? (need.length ? 'setup' : 'ready') : 'setup') : 'changes', `${run ?? 'electron-forge make'} (WiX MSI)`, has('@electron-forge/maker-wix') ? [...need, ...(tools.wix ? [] : ['Install the WiX Toolset (free).'])] : [...need, 'Add @electron-forge/maker-wix and install the WiX Toolset (free).'])
      set('win-portable', has('@electron-forge/maker-zip') ? (need.length ? 'setup' : 'ready') : 'changes', `${run ?? 'electron-forge make'} (zip of the app folder)`, has('@electron-forge/maker-zip') ? need : [...need, 'Add @electron-forge/maker-zip.'])
    } else {
      for (const k of ['win-exe', 'win-msi', 'win-portable'] as const) set(k, 'changes', 'Electron app without a packager.', ['Add electron-builder (free) and a "dist" script.'])
    }
    for (const k of ['mac-app', 'mac-dmg', 'mac-pkg'] as const) set(k, 'elsewhere', 'electron-builder / Forge on a Mac', [MAC, MAC_SIGN])
  }

  // ---- Desktop: Tauri ----
  if (has('@tauri-apps/cli') || existsSync(join(dir, 'src-tauri'))) {
    stack.push('Tauri')
    const need = [...approve, ...(tools.rust ? [] : ['Install Rust (rustup, free) – Tauri builds with it.']), 'Microsoft C++ Build Tools and WebView2 (free) must be installed.']
    const script = scriptWith(/tauri build/)
    set('win-exe', tools.rust && !approve.length && script ? 'ready' : 'setup', `${script ? `npm run ${script}` : 'tauri build'} (NSIS installer)`, need)
    set('win-msi', tools.rust && !approve.length && script ? 'ready' : 'setup', `${script ? `npm run ${script}` : 'tauri build'} (WiX MSI; Tauri fetches WiX)`, need)
    set('win-portable', 'changes', 'Tauri builds a single .exe in target/release, but it needs WebView2 on the other computer.', ['Ship it only where WebView2 is installed (Windows 10/11 usually have it).'])
    for (const k of ['mac-app', 'mac-dmg'] as const) set(k, 'elsewhere', 'tauri build on a Mac', [MAC, MAC_SIGN])
  }

  // ---- Mobile ----
  const android = (how: string, extra: string[] = []): void => {
    const need = [...approve, ...(tools.java ? [] : ['Install a Java JDK 17 or newer (free, e.g. Eclipse Temurin).']), ...(tools.androidSdk ? [] : ['Install the Android SDK (free, Android Studio or the command-line tools) and set ANDROID_HOME.']), ...extra]
    const ok = tools.java && tools.androidSdk && !approve.length
    set('android-apk', ok ? 'ready' : 'setup', `${how} – debug APK; a release APK needs your signing key`, [...need, 'For release: a keystore (signing key) you create and keep safe – lose it and you cannot update the app.'])
    set('android-aab', ok ? 'setup' : 'setup', `${how} (bundleRelease) – for Google Play`, [...need, 'A keystore (signing key) and a Google Play developer account (one-time fee) to publish.'])
  }
  if (has('@capacitor/android') || existsSync(join(dir, 'android', 'gradlew.bat'))) {
    stack.push(has('@capacitor/android') ? 'Capacitor' : 'Android (Gradle)')
    android('Gradle (android/gradlew assembleDebug / bundleRelease)', has('@capacitor/android') ? ['Run the web build and "npx cap sync" first.'] : [])
  }
  if (has('@capacitor/ios') || existsSync(join(dir, 'ios', 'App'))) set('ios-ipa', 'elsewhere', 'Xcode on a Mac', [IOS])
  if (has('react-native') && !has('expo')) {
    stack.push('React Native')
    if (existsSync(join(dir, 'android'))) android('Gradle (android/gradlew)')
    set('ios-ipa', 'elsewhere', 'Xcode on a Mac', [IOS])
  }
  if (has('expo')) {
    stack.push('Expo')
    if (existsSync(join(dir, 'android'))) android('Gradle (android/gradlew, after "npx expo prebuild")')
    else set('android-apk', 'setup', '"npx expo prebuild" creates the Android project, then Gradle builds it', ['Approve and run "expo prebuild" (it adds an android folder to the project).', ...(tools.java ? [] : ['Install a Java JDK 17+.']), ...(tools.androidSdk ? [] : ['Install the Android SDK.'])])
    set('ios-ipa', 'elsewhere', 'Xcode on a Mac, or Expo\u2019s EAS cloud build (an Expo account; the free plan has a monthly build limit)', [IOS])
  }
  if (existsSync(join(dir, 'pubspec.yaml')) && /flutter:/.test(read(join(dir, 'pubspec.yaml')))) {
    stack.push('Flutter')
    const need = tools.flutter ? [] : ['Install the Flutter SDK (free).']
    set('android-apk', tools.flutter && tools.androidSdk ? 'ready' : 'setup', 'flutter build apk', [...need, ...(tools.androidSdk ? [] : ['Install the Android SDK.']), 'For release: your keystore (signing key).'])
    set('android-aab', 'setup', 'flutter build appbundle – for Google Play', [...need, 'A keystore and a Google Play developer account (one-time fee).'])
    if (existsSync(join(dir, 'windows'))) set('win-exe', tools.flutter ? 'setup' : 'setup', 'flutter build windows (an app folder; an installer needs an extra tool such as Inno Setup or MSIX)', [...need, 'Visual Studio with "Desktop development with C++" (Community edition is free for individuals).'])
    set('ios-ipa', 'elsewhere', 'flutter build ipa on a Mac', [IOS])
    if (existsSync(join(dir, 'macos'))) set('mac-app', 'elsewhere', 'flutter build macos on a Mac', [MAC, MAC_SIGN])
  }

  // Everything not recognised: say why not.
  const targets: BuildTargetFit[] = BUILD_TARGETS.map(
    (t) =>
      fits.get(t.key) ??
      ({
        key: t.key,
        fit: 'no',
        how: t.group === 'Web' ? 'Not a website.' : t.group === 'iOS' ? 'Not a mobile app (no Capacitor, React Native, Expo or Flutter found).' : t.group === 'Android' ? 'Not a mobile app (no Capacitor, React Native, Expo, Flutter or Gradle project found).' : 'Not a desktop app (no Electron, Tauri or Flutter desktop project found).',
        needs: t.group === 'macOS' ? [MAC] : t.group === 'iOS' ? [IOS] : []
      } satisfies BuildTargetFit)
  )
  return { appId: app.id, name: app.name, stack: [...new Set(stack)], buildScript: app.buildScript, scriptsApproved: app.commandsApproved, targets }
}

export async function projectBuildPlan(actor: Actor, req: { projectId?: unknown } | undefined): Promise<ProjectBuildPlan | null> {
  if (!isAdmin(actor)) return null
  const p = await getPrisma().project.findUnique({
    where: { id: String(req?.projectId ?? '') },
    select: { id: true, apps: { orderBy: [{ startOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, path: true, framework: true, buildCommand: true, commandsApproved: true } } }
  })
  if (!p) return null
  const tools = buildTools()
  return { projectId: p.id, tools, apps: p.apps.map((a) => appBuildPlan({ id: a.id, name: a.name, path: a.path, framework: a.framework, buildScript: scriptName(a.buildCommand), commandsApproved: a.commandsApproved }, tools)) }
}

/** "npm run build" → "build" (DDCC stores build commands in that form). */
const scriptName = (cmd: string | null): string | null => (cmd ? (/^(?:npm|pnpm|yarn|bun) run ([\w:.@/-]+)$/.exec(cmd)?.[1] ?? cmd) : null)
