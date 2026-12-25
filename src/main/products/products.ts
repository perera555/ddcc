import type { ActionResult } from '../../shared/ipc'
import { PRODUCT_VERSION_RE, type ProductInput, type ProductReview, type ProductRow } from '../../shared/products'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { Prisma } from '../database/generated/client'
import { reviewApps } from './review'

/** Phase 14 step 1: products in the Commercial Product Studio. Administrators only; never touches project files. */

const isAdmin = (a: Actor): boolean => a.role === 'OWNER' || a.role === 'ADMIN'
const reviewing = new Set<string>()

function stateOf(review: unknown): ProductRow['reviewState'] {
  const r = review as ProductReview | null
  if (!r) return 'none'
  return r.blockers?.length ? 'blocked' : r.warnings?.length ? 'warnings' : 'ok'
}

export async function listProducts(actor: Actor): Promise<ProductRow[] | null> {
  if (!isAdmin(actor)) return null
  const rows = await getPrisma().product.findMany({ include: { project: { select: { name: true, apps: { select: { id: true, name: true } } } } }, orderBy: { createdAt: 'desc' } })
  return rows.map((p) => {
    const ids = Array.isArray(p.appIds) ? (p.appIds as string[]) : []
    return {
      id: p.id,
      projectId: p.projectId,
      projectName: p.project?.name ?? null,
      name: p.name,
      version: p.version,
      apps: ids.map((id) => ({ id, name: p.project?.apps.find((a) => a.id === id)?.name ?? '(app removed)' })),
      reviewedAt: p.reviewedAt?.toISOString() ?? null,
      reviewState: stateOf(p.review),
      createdAt: p.createdAt.toISOString()
    }
  })
}

export async function saveProduct(actor: Actor, req: Partial<ProductInput> | undefined): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators prepare products.' }
  const prisma = getPrisma()
  const name = String(req?.name ?? '').trim()
  const version = String(req?.version ?? '').trim()
  if (name.length < 2 || name.length > 80) return { ok: false, error: 'Give the product a name (2–80 characters).' }
  if (!PRODUCT_VERSION_RE.test(version)) return { ok: false, error: 'Version like 1.0.0 (optionally 1.0.0-beta.1).' }
  const project = await prisma.project.findUnique({ where: { id: String(req?.projectId ?? '') }, select: { id: true, apps: { select: { id: true } } } })
  if (!project) return { ok: false, error: 'Project not found.' }
  const appIds = Array.isArray(req?.appIds) ? [...new Set(req.appIds.map(String))] : []
  if (!appIds.length) return { ok: false, error: 'Tick at least one app of the project.' }
  if (appIds.some((id) => !project.apps.some((a) => a.id === id))) return { ok: false, error: 'An app does not belong to this project.' }
  if (req?.id) {
    const cur = await prisma.product.findUnique({ where: { id: String(req.id) } })
    if (!cur) return { ok: false, error: 'Product not found.' }
    const changedApps = JSON.stringify(cur.appIds) !== JSON.stringify(appIds) || cur.projectId !== project.id
    // Other apps: the old review no longer fits.
    await prisma.product.update({ where: { id: cur.id }, data: { name, version, projectId: project.id, appIds, ...(changedApps ? { review: Prisma.DbNull, reviewedAt: null } : {}) } })
    await prisma.auditLog.create({ data: { actorId: actor.id, action: 'product.updated', targetType: 'Product', targetId: cur.id, details: { name, version, apps: appIds.length } } })
    return { ok: true, id: cur.id }
  }
  const p = await prisma.product.create({ data: { name, version, projectId: project.id, appIds, createdById: actor.id } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'product.created', targetType: 'Product', targetId: p.id, details: { name, version, apps: appIds.length } } })
  return { ok: true, id: p.id }
}

export async function reviewProduct(actor: Actor, req: { id?: unknown } | undefined): Promise<{ ok: true; review: ProductReview } | { ok: false; error: string }> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators review products.' }
  const prisma = getPrisma()
  const p = await prisma.product.findUnique({ where: { id: String(req?.id ?? '') }, include: { project: { select: { rootPath: true, analysis: true, apps: { select: { id: true, name: true, path: true } } } } } })
  if (!p) return { ok: false, error: 'Product not found.' }
  if (!p.project) return { ok: false, error: 'The project of this product was removed from DDCC.' }
  if (reviewing.has(p.id)) return { ok: false, error: 'The review is already running.' }
  const ids = (p.appIds as string[]) ?? []
  const apps = p.project.apps.filter((a) => ids.includes(a.id))
  if (!apps.length) return { ok: false, error: 'None of the product apps exist any more; edit the product.' }
  reviewing.add(p.id)
  try {
    const details = (p.project.analysis as { details?: { license?: string | null } } | null)?.details
    const review = await reviewApps(apps, p.project.rootPath, details?.license ?? null)
    await prisma.product.update({ where: { id: p.id }, data: { review: review as never, reviewedAt: new Date(review.at) } })
    await prisma.auditLog.create({ data: { actorId: actor.id, action: 'product.reviewed', targetType: 'Product', targetId: p.id, details: { blockers: review.blockers.length, warnings: review.warnings.length, components: review.components.length } } })
    return { ok: true, review }
  } finally {
    reviewing.delete(p.id)
  }
}

export async function productReview(actor: Actor, req: { id?: unknown } | undefined): Promise<ProductReview | null> {
  if (!isAdmin(actor)) return null
  const p = await getPrisma().product.findUnique({ where: { id: String(req?.id ?? '') }, select: { review: true } })
  return (p?.review as ProductReview | null) ?? null
}

/** Removes the product record only; the project and all its files stay. */
export async function removeProduct(actor: Actor, req: { id?: unknown; confirm?: unknown } | undefined): Promise<ActionResult> {
  if (!isAdmin(actor)) return { ok: false, error: 'Only administrators remove products.' }
  if (req?.confirm !== true) return { ok: false, error: 'Confirm first.' }
  const prisma = getPrisma()
  const p = await prisma.product.findUnique({ where: { id: String(req?.id ?? '') } })
  if (!p) return { ok: false, error: 'Product not found.' }
  const licences = await prisma.productLicence.count({ where: { productId: p.id } })
  if (licences) return { ok: false, error: `This product has ${licences} licence(s) issued. They are business records and stay; the product cannot be removed.` }
  const [orders, releases, tickets] = await Promise.all([prisma.productOrder.count({ where: { productId: p.id } }), prisma.productRelease.count({ where: { productId: p.id } }), prisma.supportTicket.count({ where: { productId: p.id } })])
  if (orders || releases || tickets) return { ok: false, error: `This product has ${orders} order(s), ${releases} release(s) and ${tickets} support request(s). They are business records and stay; the product cannot be removed.` }
  await prisma.product.delete({ where: { id: p.id } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'product.removed', targetType: 'Product', targetId: p.id, details: { name: p.name } } })
  return { ok: true }
}
