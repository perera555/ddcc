import { shell } from 'electron'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync, writeSync, type Dirent } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import type { ActionResult } from '../../shared/ipc'
import type { PackagePlan, PackageRow, ProductConfigPreview, ProductReview, SbomComponent } from '../../shared/products'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { scanFolder } from '../security/secret-scan'
import { configPreview, productsRoot } from './branding'
import { EXAMPLE, PRIVATE } from './review'
import { existingPublicKeyPem } from './licences'
import { recordRelease } from './marketplace'
import { VERIFY_LICENCE_JS } from '../../shared/licences'

/**
 * Phase 14 step 3: the final customer package, only after approval. It is built from DDCC's copies of the
 * latest successful builds (Build centre) plus generated documents: product licence, third-party notices,
 * SBOM (CycloneDX 1.5), README, install guide, release notes, branding and settings. Private files and source
 * maps are left out; nothing in the project is changed or removed. Each package is a new ZIP with a SHA-256 file.
 */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const TOKEN_MS = 15 * 60 * 1000
const MAX_TOTAL = 3.5 * 1024 ** 3
type PlanFile = { rel: string; src: string; size: number; mtime: number }
type Pending = { productId: string; customerId: string | null; actorId: string; expires: number; files: PlanFile[]; fileName: string }
const pending = new Map<string, Pending>()
const packaging = new Set<string>()

const slug = (s: string): string => s.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'product'
const packagesDir = (productId: string): string => join(productsRoot(), productId, 'packages')

function walkFiles(root: string, excluded: { file: string; why: string }[], prefix: string): PlanFile[] {
  const out: PlanFile[] = []
  const queue = [{ dir: root, rel: '' }]
  while (queue.length) {
    const { dir, rel } = queue.shift()!
    let entries: Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isSymbolicLink()) {
        excluded.push({ file: `${prefix}/${r}`, why: 'link (not followed)' })
        continue
      }
      if (e.isDirectory()) {
        queue.push({ dir: join(dir, e.name), rel: r })
        continue
      }
      if (!e.isFile()) continue
      const hit = !EXAMPLE.test(e.name) ? PRIVATE.find((p) => p.re.test(e.name)) : undefined
      if (hit) {
        excluded.push({ file: `${prefix}/${r}`, why: hit.why })
        continue
      }
      if (/\.map$/i.test(e.name)) {
        excluded.push({ file: `${prefix}/${r}`, why: 'source map (would reveal the source code)' })
        continue
      }
      const st = statSync(join(dir, e.name))
      out.push({ rel: `${prefix}/${r}`, src: join(dir, e.name), size: st.size, mtime: st.mtimeMs })
    }
  }
  return out
}

export async function preparePackage(actor: Actor, req: { id?: unknown; customerId?: unknown; acceptReview?: unknown } | undefined): Promise<PackagePlan | { error: string }> {
  if (!isAdmin(actor)) return { error: 'Only administrators package products.' }
  const prisma = getPrisma()
  const p = await prisma.product.findUnique({ where: { id: String(req?.id ?? '') }, include: { project: { select: { apps: { select: { id: true, name: true } } } } } })
  if (!p) return { error: 'Product not found.' }
  const cfg = await configPreview(actor, { id: p.id, customerId: req?.customerId })
  if (!cfg) return { error: 'Customer not found.' }
  const blockers: string[] = []
  const warnings: string[] = []
  const review = p.review as ProductReview | null
  if (!review) blockers.push('Run "Review for sale" first.')
  else {
    const age = Date.now() - new Date(review.at).getTime()
    if (age > 7 * 24 * 3600 * 1000) warnings.push('The review is more than a week old; run it again if the code changed.')
    if (review.blockers.length && req?.acceptReview !== true) blockers.push(`The review found ${review.blockers.length} point(s) that block a sale. Fix them, or tick that a person has reviewed them.`)
    if (review.blockers.length && req?.acceptReview === true) warnings.push(`Packaging although the review found: ${review.blockers.join(' ')}`)
  }
  if (cfg.empty.length) warnings.push(`Settings without a value: ${cfg.empty.join(', ')}.`)
  const ids = (p.appIds as string[]) ?? []
  const excluded: { file: string; why: string }[] = []
  const files: PlanFile[] = []
  const apps: PackagePlan['apps'] = []
  for (const id of ids) {
    const app = p.project?.apps.find((a) => a.id === id)
    if (!app) {
      blockers.push('An app of the product no longer exists; edit the product.')
      continue
    }
    const b = await prisma.build.findFirst({ where: { appId: id, state: 'succeeded', outputPath: { not: null } }, orderBy: { startedAt: 'desc' } })
    if (!b?.outputPath || !existsSync(b.outputPath)) {
      blockers.push(`${app.name} has no kept successful build. Build it in the Build tab first.`)
      apps.push({ name: app.name, build: null, files: 0, bytes: 0 })
      continue
    }
    const list = walkFiles(b.outputPath, excluded, `apps/${slug(app.name)}`)
    const secrets = (await scanFolder(b.outputPath)).hits.filter((h) => h.severity === 'CRITICAL' || h.severity === 'HIGH')
    if (secrets.length) blockers.push(`${app.name}: the build output contains ${secrets.length} credential(s) (for example ${secrets[0].file}:${secrets[0].line}, ${secrets[0].title}). Remove them from the code and build again.`)
    files.push(...list)
    apps.push({ name: app.name, build: b.startedAt.toISOString(), files: list.length, bytes: list.reduce((n, f) => n + f.size, 0) })
  }
  const bytes = files.reduce((n, f) => n + f.size, 0)
  if (bytes > MAX_TOTAL) blockers.push('The package would be larger than 3.5 GB.')
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const fileName = `${slug(cfg.branding.productName || p.name)}-${p.version}${cfg.customer ? `-${slug(cfg.customer)}` : ''}-${stamp}.zip`
  const documents = ['LICENSE.txt', 'THIRD-PARTY-NOTICES.txt', 'sbom.cdx.json', 'README.md', 'INSTALL.md', 'RELEASE-NOTES.md', 'config/branding.json', 'config/settings.json', ...(cfg.branding.logo ? [`config/${cfg.branding.logo.replace(/-\d+(\.\w+)$/, '$1')}`] : [])]
  let token: string | null = null
  if (!blockers.length) {
    token = randomBytes(18).toString('base64url')
    pending.set(token, { productId: p.id, customerId: req?.customerId ? String(req.customerId) : null, actorId: actor.id, expires: Date.now() + TOKEN_MS, files, fileName })
  }
  return { token, customer: cfg.customer, fileName, apps, documents, excluded: excluded.slice(0, 300), bytes, blockers, warnings }
}

// ── Generated documents ─────────────────────────────────────────────────────

function licenceText(cfg: ProductConfigPreview, version: string, custom: string): string {
  if (custom.trim()) return custom.trim() + '\n'
  const owner = cfg.branding.company || 'The licensor'
  const product = cfg.branding.productName
  const licensee = cfg.customer ?? 'the customer named in the purchase'
  return `${product} ${version} – Software Licence

Licensor: ${owner}
Licensee: ${licensee}
${cfg.branding.copyright || `Copyright © ${new Date().getFullYear()} ${owner}. All rights reserved.`}

1. Grant. The licensor grants the licensee a non-exclusive, non-transferable licence to install and use this software for the licensee's own purposes, within the terms agreed at purchase (number of users, devices or sites, and period).
2. Restrictions. The licensee may not resell, sublicense, rent or publish the software, and may not remove copyright or licence notices.
3. Third-party components. The software includes components owned by others. They are licensed under their own terms, listed in THIRD-PARTY-NOTICES.txt; those terms apply to those components.
4. No warranty. The software is provided "as is", without warranty of any kind, to the extent the law allows. The licensor is not liable for indirect or consequential damage.
5. End. The licence ends if its terms are broken. The licensee must then stop using and delete the software.

This text was produced by DDCC from a general template. It is not legal advice; have it checked for your country and your sales terms.
`
}

function findLicenceFile(dirs: string[]): string | null {
  for (const d of dirs) {
    let names: string[] = []
    try {
      names = readdirSync(d)
    } catch {
      continue
    }
    const n = names.find((x) => /^(licen[cs]e|copying|notice)(\.|$|-)/i.test(x))
    if (n) {
      try {
        const t = readFileSync(join(d, n), 'utf8')
        return t.length > 65536 ? `${t.slice(0, 65536)}\n[shortened]` : t
      } catch {
        /* unreadable */
      }
    }
  }
  return null
}

function noticesText(product: string, comps: SbomComponent[], appPaths: Map<string, string>): string {
  const parts = [`THIRD-PARTY NOTICES – ${product}\n\nThis product includes the following components. Each is licensed under its own terms, given below where the package ships them.\nAutomatically collected; not legal clearance.\n`]
  for (const c of comps) {
    const appDir = appPaths.get(c.app)
    const dirs = appDir ? [join(appDir, c.ecosystem === 'npm' ? 'node_modules' : 'vendor', ...c.name.split('/'))] : []
    const text = findLicenceFile(dirs)
    parts.push(`${'='.repeat(72)}\n${c.name} ${c.version}\nLicence: ${c.licence ?? 'not stated – check before selling'}\n${text ? `\n${text.trim()}\n` : '\n(The package does not ship a licence file. See the licence named above.)\n'}`)
  }
  return parts.join('\n')
}

function purl(c: SbomComponent): string {
  if (c.ecosystem === 'composer') return `pkg:composer/${c.name}@${encodeURIComponent(c.version)}`
  const [scope, name] = c.name.startsWith('@') ? c.name.split('/') : [null, c.name]
  return `pkg:npm/${scope ? `${encodeURIComponent(scope)}/` : ''}${encodeURIComponent(name)}@${encodeURIComponent(c.version)}`
}

function sbomJson(product: string, version: string, company: string, comps: SbomComponent[]): string {
  return JSON.stringify(
    {
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
      serialNumber: `urn:uuid:${randomUUID()}`,
      version: 1,
      metadata: { timestamp: new Date().toISOString(), tools: { components: [{ type: 'application', name: 'DDCC' }] }, component: { type: 'application', name: product, version, ...(company ? { supplier: { name: company } } : {}) } },
      components: comps.map((c) => ({
        type: 'library',
        name: c.name,
        version: c.version,
        purl: purl(c),
        ...(c.licence ? { licenses: /\s(OR|AND)\s|^\(/.test(c.licence) ? [{ expression: c.licence }] : [{ license: /^[A-Za-z0-9.+-]+$/.test(c.licence) ? { id: c.licence } : { name: c.licence } }] } : {})
      }))
    },
    null,
    2
  )
}

// ── ZIP writer (stored or deflated; no ZIP64, so the size is limited above) ──

function writeZip(path: string, entries: { name: string; data?: Buffer; src?: string }[]): { bytes: number; sha256: string } {
  const fd = openSync(path, 'wx')
  const central: Buffer[] = []
  let off = 0
  const now = new Date()
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  try {
    for (const e of entries) {
      const data = e.data ?? readFileSync(e.src!)
      const crc = crc32(data)
      const deflated = data.length > 64 ? deflateRawSync(data, { level: 6 }) : null
      const useDeflate = !!deflated && deflated.length < data.length
      const body = useDeflate ? deflated! : data
      const name = Buffer.from(e.name, 'utf8')
      const lh = Buffer.alloc(30)
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(useDeflate ? 8 : 0, 8)
      lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26)
      writeSync(fd, lh); writeSync(fd, name); writeSync(fd, body)
      const ch = Buffer.alloc(46)
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(useDeflate ? 8 : 0, 10)
      ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42)
      central.push(ch, name)
      off += 30 + name.length + body.length
      if (off > 0xfffffff0) throw new Error('The package became too large for a ZIP file.')
    }
    const cd = Buffer.concat(central)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16)
    writeSync(fd, cd); writeSync(fd, end)
  } finally {
    closeSync(fd)
  }
  const hash = createHash('sha256').update(readFileSync(path)).digest('hex')
  return { bytes: statSync(path).size, sha256: hash }
}

export async function startPackage(actor: Actor, req: { token?: unknown; confirm?: unknown; releaseNotes?: unknown; licenceText?: unknown } | undefined): Promise<{ ok: true; file: string; bytes: number; sha256: string } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators package products.' }
  const t = pending.get(String(req?.token ?? ''))
  if (!t || t.expires < Date.now() || t.actorId !== actor.id) return { ok: false, error: 'This approval has expired. Prepare the package again.' }
  if (req?.confirm !== true) return { ok: false, error: 'Approve the package first.' }
  pending.delete(String(req?.token))
  if (packaging.has(t.productId)) return { ok: false, error: 'A package for this product is being made.' }
  for (const f of t.files) {
    const st = existsSync(f.src) ? statSync(f.src) : null
    if (!st || st.size !== f.size || st.mtimeMs !== f.mtime) return { ok: false, error: `${f.rel} changed after the preview. Prepare the package again.` }
  }
  const prisma = getPrisma()
  const p = await prisma.product.findUnique({ where: { id: t.productId }, include: { project: { select: { apps: { select: { name: true, path: true } } } } } })
  const cfg = await configPreview(actor, { id: t.productId, customerId: t.customerId ?? undefined })
  if (!p || !cfg) return { ok: false, error: 'Product or customer not found.' }
  const review = (p.review as unknown as ProductReview | null) ?? ({ components: [] } as unknown as ProductReview)
  packaging.add(p.id)
  try {
    const notes = String(req?.releaseNotes ?? '').trim().slice(0, 20000)
    const custom = String(req?.licenceText ?? '').slice(0, 100000)
    const appPaths = new Map((p.project?.apps ?? []).map((a) => [a.name, a.path]))
    const product = cfg.branding.productName
    const docs: { name: string; data: Buffer }[] = [
      { name: 'LICENSE.txt', data: Buffer.from(licenceText(cfg, p.version, custom)) },
      { name: 'THIRD-PARTY-NOTICES.txt', data: Buffer.from(noticesText(product, review.components, appPaths)) },
      { name: 'sbom.cdx.json', data: Buffer.from(sbomJson(product, p.version, cfg.branding.company, review.components)) },
      {
        name: 'README.md',
        data: Buffer.from(`# ${product} ${p.version}\n\n${cfg.branding.company ? `By ${cfg.branding.company}. ` : ''}${cfg.customer ? `Prepared for ${cfg.customer}.` : ''}\n\n${cfg.branding.website ? `Website: ${cfg.branding.website}\n\n` : ''}${cfg.branding.supportEmail ? `Support: ${cfg.branding.supportEmail}\n\n` : ''}## Contents\n\n${t.files.length} application file(s) in \`apps/\`, settings and branding in \`config/\`, licence terms in LICENSE.txt, third-party licences in THIRD-PARTY-NOTICES.txt and the parts list in sbom.cdx.json (CycloneDX).\n`)
      },
      {
        name: 'INSTALL.md',
        data: Buffer.from(`# Installing ${product}\n\n${[...new Set(t.files.map((f) => f.rel.split('/')[1]))].map((a) => {
          const own = t.files.filter((f) => f.rel.split('/')[1] === a)
          const web = own.some((f) => f.rel.startsWith(`apps/${a}/web/`))
          const pkgs = own.filter((f) => /\.(exe|msi|apk|aab|dmg|pkg|ipa|appimage|deb|zip)$/i.test(f.rel)).map((f) => basename(f.rel))
          return `## ${a}\n\n${web ? `- Website: copy the folder \`apps/${a}/web\` to your web server or static host (it is the production build).\n` : ''}${pkgs.length ? `- Installers / packages: ${pkgs.join(', ')} – run or upload the one for your platform.\n` : ''}${!web && !pkgs.length ? '- See the files in this folder.\n' : ''}`
        }).join('\n')}\n## Settings\n\n\`config/settings.json\` holds this copy's settings. Passwords, keys and database addresses are not included: enter your own when installing (for example in your hosting provider's environment settings).\n`)
      },
      { name: 'RELEASE-NOTES.md', data: Buffer.from(`# ${product} ${p.version} – release notes\n\n${notes || `Version ${p.version}, packaged ${new Date().toISOString().slice(0, 10)}.`}\n`) },
      { name: 'config/branding.json', data: Buffer.from(JSON.stringify({ ...cfg.branding, logo: cfg.branding.logo ? `config/${cfg.branding.logo.replace(/-\d+(\.\w+)$/, '$1')}` : null }, null, 2)) },
      { name: 'config/settings.json', data: Buffer.from(JSON.stringify(cfg.settings, null, 2)) }
    ]
    if (p.docs?.trim()) docs.push({ name: 'USER-GUIDE.md', data: Buffer.from(p.docs) })
    const pem = await existingPublicKeyPem()
    if (pem) docs.push({ name: 'licence/public-key.pem', data: Buffer.from(pem) }, { name: 'licence/verify-licence.js', data: Buffer.from(VERIFY_LICENCE_JS) })
    if (cfg.branding.logo) {
      const src = join(productsRoot(), p.id, cfg.branding.logo)
      if (existsSync(src)) docs.push({ name: `config/${cfg.branding.logo.replace(/-\d+(\.\w+)$/, '$1')}`, data: readFileSync(src) })
    }
    const dir = packagesDir(p.id)
    mkdirSync(dir, { recursive: true })
    const path = join(dir, t.fileName)
    if (!resolve(path).startsWith(resolve(dir) + sep)) return { ok: false, error: 'Bad package name.' }
    const result = writeZip(path, [...docs, ...t.files.map((f) => ({ name: f.rel, src: f.src }))])
    writeFileSync(`${path}.sha256`, `${result.sha256}  ${t.fileName}\n`, { flag: 'wx' })
    await recordRelease(p.id, p.version, notes || null)
    await prisma.auditLog.create({ data: { actorId: actor.id, action: 'product.packaged', targetType: 'Product', targetId: p.id, details: { file: t.fileName, customer: cfg.customer, bytes: result.bytes, sha256: result.sha256, files: t.files.length } } })
    return { ok: true, file: t.fileName, bytes: result.bytes, sha256: result.sha256 }
  } catch (e) {
    return { ok: false, error: `Packaging failed: ${e instanceof Error ? e.message : String(e)}` }
  } finally {
    packaging.delete(p.id)
  }
}

export async function listPackages(actor: Actor, req: { id?: unknown } | undefined): Promise<PackageRow[] | null> {
  if (!isAdmin(actor)) return null
  const dir = packagesDir(String(req?.id ?? '').replace(/[^\w-]/g, ''))
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => f.endsWith('.zip'))
    .map((f) => {
      const st = statSync(join(dir, f))
      const sum = existsSync(join(dir, `${f}.sha256`)) ? readFileSync(join(dir, `${f}.sha256`), 'utf8').split(/\s/)[0] : null
      return { file: f, bytes: st.size, sha256: sum, createdAt: st.mtime.toISOString() }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function showPackage(actor: Actor, req: { id?: unknown; file?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators open packages.' }
  const dir = packagesDir(String(req?.id ?? '').replace(/[^\w-]/g, ''))
  const file = basename(String(req?.file ?? ''))
  const path = join(dir, file)
  if (!file.endsWith('.zip') || !existsSync(path)) return { ok: false, error: 'Package not found.' }
  if (process.env['DDCC_SMOKE_TEST'] !== '1') shell.showItemInFolder(path)
  return { ok: true }
}
