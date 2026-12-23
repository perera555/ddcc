import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEPLOY_TARGETS, KIND_TEXT, type AppDeployKind, type AppDeployPlan, type DeployFit, type DeployTargetFit, type DeployTargetKey, type ProjectDeployPlan } from '../../shared/deploy'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { listConnections } from '../hosting/hosting'

/**
 * Phase 13 step 1: what each app of a project needs from a public host, and which hosts suit it.
 * Read-only: only small settings files are read (never .env files); nothing is built, run or uploaded.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'

const STATIC_BUILD = new Set(['vite-react', 'vite-vue', 'vite-svelte', 'vite', 'cra', 'react', 'vue', 'angular', 'astro'])
const JS_FRAMEWORK = new Set(['nextjs', 'nuxt', 'remix', 'sveltekit'])
const NODE_SERVER = new Set(['express', 'fastify', 'koa', 'hono', 'nestjs', 'node'])
const NOT_WEB = new Set(['electron', 'react-native', 'android'])

function readSmall(path: string): string {
  try {
    return existsSync(path) ? readFileSync(path, 'utf8').slice(0, 200_000) : ''
  } catch {
    return ''
  }
}

function pkgOf(dir: string): { scripts: Record<string, string>; deps: Record<string, string> } {
  try {
    const j = JSON.parse(readSmall(join(dir, 'package.json')) || '{}')
    return { scripts: j.scripts ?? {}, deps: { ...(j.dependencies ?? {}), ...(j.devDependencies ?? {}) } }
  } catch {
    return { scripts: {}, deps: {} }
  }
}

const configText = (dir: string, names: string[]): string => names.map((n) => readSmall(join(dir, n))).join('\n')

/** The kind of host an app needs, from its framework and (for frameworks that can do both) its own settings. */
export function deployKindOf(dir: string, framework: string | null): { kind: AppDeployKind; outputDir: string | null; notes: string[] } {
  const fw = framework ?? ''
  const notes: string[] = []
  const deps = pkgOf(dir).deps
  if (NOT_WEB.has(fw)) return { kind: 'not-web', outputDir: null, notes }
  if (fw === 'static') return { kind: 'static', outputDir: '.', notes }
  if (fw === 'nextjs') {
    const cfg = configText(dir, ['next.config.js', 'next.config.mjs', 'next.config.ts', 'next.config.cjs'])
    if (/output\s*:\s*['"]export['"]/.test(cfg)) {
      notes.push('next.config sets output: "export", so the build is plain files.')
      return { kind: 'static-build', outputDir: 'out', notes }
    }
    return { kind: 'js-framework', outputDir: '.next', notes }
  }
  if (fw === 'sveltekit') {
    if (deps['@sveltejs/adapter-static']) {
      notes.push('Uses @sveltejs/adapter-static, so the build is plain files.')
      return { kind: 'static-build', outputDir: 'build', notes }
    }
    return { kind: 'js-framework', outputDir: null, notes }
  }
  if (fw === 'astro') {
    const cfg = configText(dir, ['astro.config.mjs', 'astro.config.js', 'astro.config.ts'])
    if (/output\s*:\s*['"](server|hybrid)['"]/.test(cfg)) {
      notes.push('astro.config uses server output, so pages need a server or functions.')
      return { kind: 'js-framework', outputDir: 'dist', notes }
    }
    return { kind: 'static-build', outputDir: 'dist', notes }
  }
  if (JS_FRAMEWORK.has(fw)) return { kind: 'js-framework', outputDir: fw === 'nuxt' ? '.output' : null, notes }
  if (STATIC_BUILD.has(fw)) {
    const out = fw === 'cra' ? 'build' : fw === 'angular' ? 'dist' : 'dist'
    if (fw === 'angular') notes.push('Angular puts the files in dist/<project name>/browser (newer versions) or dist/<project name>.')
    return { kind: 'static-build', outputDir: out, notes }
  }
  if (NODE_SERVER.has(fw)) return { kind: 'node-server', outputDir: null, notes }
  return { kind: 'other-server', outputDir: null, notes }
}

const FIT: Record<DeployTargetKey, Record<AppDeployKind, [DeployFit, string]>> = {
  VERCEL: {
    static: ['good', 'Serves plain files.'],
    'static-build': ['good', 'Builds and serves it.'],
    'js-framework': ['good', 'Supports these frameworks, server parts as functions.'],
    'node-server': ['changes', 'Only as serverless functions: the server code must be adapted.'],
    'other-server': ['no', 'No PHP or long-running servers (Python only as functions, with changes).'],
    'not-web': ['no', 'Not a website.']
  },
  NETLIFY: {
    static: ['good', 'Serves plain files.'],
    'static-build': ['good', 'Builds and serves it, or takes the built folder.'],
    'js-framework': ['changes', 'Supported through Netlify\u2019s framework adapters; some features may differ.'],
    'node-server': ['changes', 'Only as Netlify Functions: the server code must be adapted.'],
    'other-server': ['no', 'No PHP or long-running servers.'],
    'not-web': ['no', 'Not a website.']
  },
  CLOUDFLARE_PAGES: {
    static: ['good', 'Serves plain files.'],
    'static-build': ['good', 'Builds and serves it, or takes the built folder.'],
    'js-framework': ['changes', 'Needs the framework\u2019s Cloudflare adapter; Node.js-only packages may not work.'],
    'node-server': ['changes', 'Only as Workers/Functions: the server code must be adapted.'],
    'other-server': ['no', 'No PHP or long-running servers.'],
    'not-web': ['no', 'Not a website.']
  },
  GITHUB_PAGES: {
    static: ['good', 'Serves plain files from the repository.'],
    'static-build': ['good', 'Serves the built files (GitHub Actions or a branch with the build).'],
    'js-framework': ['no', 'Static files only: server parts would not work.'],
    'node-server': ['no', 'Static files only.'],
    'other-server': ['no', 'Static files only.'],
    'not-web': ['no', 'Not a website.']
  },
  VPS: {
    static: ['good', 'Any web server can serve it.'],
    'static-build': ['good', 'Any web server can serve the built files.'],
    'js-framework': ['good', 'Runs with Node.js on the server.'],
    'node-server': ['good', 'Runs with Node.js on the server.'],
    'other-server': ['good', 'Runs if the server has the language installed.'],
    'not-web': ['no', 'Not a website.']
  }
}

export async function projectDeployPlan(actor: Actor, req: { projectId?: unknown } | undefined): Promise<ProjectDeployPlan | null> {
  if (!isAdmin(actor)) return null
  const p = await getPrisma().project.findUnique({
    where: { id: String(req?.projectId ?? '') },
    select: { id: true, apps: { orderBy: [{ startOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true, role: true, path: true, framework: true, buildCommand: true } }, databases: { select: { database: true, engine: true, kind: true } } }
  })
  if (!p) return null
  const connected = new Set((await listConnections()).filter((c) => c.usableHere).map((c) => c.provider))
  const localDatabases = p.databases.filter((d) => d.kind === 'LOCAL').map((d) => `${d.database} (${d.engine === 'mariadb' ? 'MariaDB' : 'PostgreSQL'})`)
  const apps: AppDeployPlan[] = p.apps.map((a) => {
    const k = deployKindOf(a.path, a.framework)
    const notes = [...k.notes]
    const usesServer = k.kind === 'js-framework' || k.kind === 'node-server' || k.kind === 'other-server'
    if (localDatabases.length && usesServer) notes.push(`This project uses ${localDatabases.join(', ')} on this computer. A public site cannot reach it: it needs an online database (from the host or your server). DDCC never opens this computer\u2019s database to the internet.`)
    if (k.kind !== 'not-web' && k.kind !== 'static' && !a.buildCommand) notes.push('No build script was found in package.json, so the host has to be told how to build it.')
    if (!existsSync(a.path)) notes.push('The app folder is missing on this computer.')
    const targets: DeployTargetFit[] = DEPLOY_TARGETS.map((t) => {
      const [fit, why] = FIT[t.key][k.kind]
      return { key: t.key, fit, why, connected: t.hostingProvider ? connected.has(t.hostingProvider) : false }
    })
    return { appId: a.id, name: a.name, role: a.role, framework: a.framework, kind: k.kind, kindText: KIND_TEXT[k.kind], buildCommand: k.kind === 'static' || k.kind === 'not-web' ? null : a.buildCommand, outputDir: k.outputDir, notes, targets }
  })
  return { projectId: p.id, localDatabases, apps }
}
