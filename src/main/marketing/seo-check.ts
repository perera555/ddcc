import type { SeoCheckResult, SeoCheckRow, SeoItem, SharePreview } from '../../shared/seo'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'
import { explainNetworkError, siteTestTarget } from '../websites/site-check'

/**
 * Phase 18 step 6a: website marketing check for websites you added (and confirmed you own) in Websites.
 * Ordinary visits only, like a search engine: the home page, robots.txt, the sitemap, the sharing picture
 * and the icon. Nothing is changed on the website; the results say what to change and where.
 */

const TIMEOUT_MS = 20000
const MAX_BYTES = 2 * 1024 * 1024
const UA = 'DDCC-MarketingCheck/0.1 (website owner check)'

interface Got {
  status: number
  url: string
  type: string
  headers: Headers
  body: string
}

async function get(url: string, wantBody = true): Promise<Got> {
  let res: Response
  try {
    res = await fetch(siteTestTarget(url), { redirect: 'follow', headers: { 'user-agent': UA, accept: 'text/html,application/xml,text/plain,*/*' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e) {
    throw new Error(explainNetworkError(e))
  }
  let body = ''
  if (wantBody && res.body) {
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.length
      if (size >= MAX_BYTES) {
        await reader.cancel().catch(() => undefined)
        break
      }
    }
    body = Buffer.concat(chunks).toString('utf8')
  } else void res.body?.cancel().catch(() => undefined)
  return { status: res.status, url: res.url && !res.url.startsWith('http://127.0.0.1') ? res.url : url, type: res.headers.get('content-type') ?? '', headers: res.headers, body }
}

const decode = (s: string): string =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /([a-zA-Z_:.-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>"']+))/g
  let m: RegExpExecArray | null
  while ((m = re.exec(tag))) out[m[1].toLowerCase()] = decode(m[3] ?? m[4] ?? m[5] ?? '')
  return out
}
const tagsOf = (html: string, name: string): Array<Record<string, string>> => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((m) => attrs(m[0]))

/** Pure: reviews one page's HTML. Also used by the tests. */
export function analysePage(rawHtml: string, pageUrl: string, headers: Headers): { items: SeoItem[]; preview: SharePreview; ogImage: string | null; hasIconLink: boolean } {
  const ldJson = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json/i.test(rawHtml)
  const html = rawHtml.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
  const items: SeoItem[] = []
  const add = (i: SeoItem): void => void items.push(i)
  const host = new URL(pageUrl).host
  const metas = tagsOf(html, 'meta')
  const meta = (key: string): string | null => {
    const m = metas.find((a) => (a['name'] ?? a['property'] ?? '').toLowerCase() === key)
    return m && m['content'] ? m['content'] : null
  }
  const links = tagsOf(html, 'link')
  const rel = (r: string): Record<string, string> | undefined => links.find((a) => (a['rel'] ?? '').toLowerCase().split(/\s+/).includes(r))

  const titleM = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const title = titleM ? decode(titleM[1]) : ''
  if (!title) add({ key: 'title', group: 'Search engines', label: 'Page title', status: 'fail', detail: 'The page has no title.', fix: 'Add <title>Your shop – what you sell</title> inside <head>. Search results show it as the blue link.' })
  else if (title.length < 10 || title.length > 60) add({ key: 'title', group: 'Search engines', label: 'Page title', status: 'warn', detail: `"${title}" (${title.length} characters).`, fix: 'Use 10 to 60 characters: search engines cut longer titles, and very short ones say little.' })
  else add({ key: 'title', group: 'Search engines', label: 'Page title', status: 'pass', detail: `"${title}"` })

  const desc = meta('description')
  if (!desc) add({ key: 'description', group: 'Search engines', label: 'Description', status: 'fail', detail: 'No description.', fix: 'Add <meta name="description" content="…"> (50 to 160 characters). Search results show it under the title.' })
  else if (desc.length < 50 || desc.length > 160) add({ key: 'description', group: 'Search engines', label: 'Description', status: 'warn', detail: `${desc.length} characters.`, fix: 'Use 50 to 160 characters so search results show it whole.' })
  else add({ key: 'description', group: 'Search engines', label: 'Description', status: 'pass', detail: desc })

  const robotsMeta = `${meta('robots') ?? ''} ${headers.get('x-robots-tag') ?? ''}`.toLowerCase()
  if (/noindex/.test(robotsMeta)) add({ key: 'noindex', group: 'Search engines', label: 'Allowed in search results', status: 'fail', detail: 'The page tells search engines not to list it (noindex).', fix: 'Remove "noindex" from the robots meta tag or the X-Robots-Tag header, unless you really want it hidden.' })
  else add({ key: 'noindex', group: 'Search engines', label: 'Allowed in search results', status: 'pass', detail: 'No noindex instruction.' })

  const canonical = rel('canonical')?.['href']
  if (!canonical) add({ key: 'canonical', group: 'Search engines', label: 'Main address (canonical)', status: 'info', detail: 'Not set.', fix: 'Optional: add <link rel="canonical" href="…"> with the page’s main address, so copies (www / non-www, ?ref=…) count as one page.' })
  else {
    let other = false
    try {
      other = new URL(canonical, pageUrl).host.replace(/^www\./, '') !== host.replace(/^www\./, '')
    } catch {
      other = true
    }
    add(other ? { key: 'canonical', group: 'Search engines', label: 'Main address (canonical)', status: 'warn', detail: `Points to another website: ${canonical}`, fix: 'Search engines will list that address instead of this one. Check that this is intended.' } : { key: 'canonical', group: 'Search engines', label: 'Main address (canonical)', status: 'pass', detail: canonical })
  }

  add(ldJson ? { key: 'structured', group: 'Search engines', label: 'Structured data', status: 'pass', detail: 'Found (JSON-LD).' } : { key: 'structured', group: 'Search engines', label: 'Structured data', status: 'info', detail: 'None found.', fix: 'Optional: JSON-LD (schema.org Organization, Product, LocalBusiness) can give richer search results.' })

  const h1 = (html.match(/<h1\b/gi) ?? []).length
  add(h1 === 1 ? { key: 'h1', group: 'Page basics', label: 'Main heading', status: 'pass', detail: 'One main heading (h1).' } : { key: 'h1', group: 'Page basics', label: 'Main heading', status: 'warn', detail: h1 === 0 ? 'No main heading (h1).' : `${h1} main headings (h1).`, fix: 'Use exactly one <h1> that says what the page is about.' })

  const lang = tagsOf(html, 'html')[0]?.['lang']
  add(lang ? { key: 'lang', group: 'Page basics', label: 'Language', status: 'pass', detail: lang } : { key: 'lang', group: 'Page basics', label: 'Language', status: 'warn', detail: 'Not set.', fix: 'Add lang to the html tag, for example <html lang="en">.' })

  add(meta('viewport') ? { key: 'viewport', group: 'Page basics', label: 'Works on phones', status: 'pass', detail: 'Viewport set.' } : { key: 'viewport', group: 'Page basics', label: 'Works on phones', status: 'fail', detail: 'No viewport tag: phones show a tiny desktop page.', fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.' })

  const imgs = tagsOf(html, 'img')
  const noAlt = imgs.filter((a) => !('alt' in a)).length
  add(noAlt === 0 ? { key: 'alt', group: 'Page basics', label: 'Picture descriptions', status: 'pass', detail: imgs.length ? `All ${imgs.length} picture(s) have a description (alt).` : 'No pictures on the page.' } : { key: 'alt', group: 'Page basics', label: 'Picture descriptions', status: 'warn', detail: `${noAlt} of ${imgs.length} picture(s) have no alt text.`, fix: 'Add alt="what the picture shows" to each picture (alt="" for decoration only).' })

  const ogTitle = meta('og:title')
  const ogDesc = meta('og:description')
  let ogImage = meta('og:image')
  try {
    ogImage = ogImage ? new URL(ogImage, pageUrl).toString() : null
  } catch {
    ogImage = null
  }
  add(ogTitle ? { key: 'og:title', group: 'Sharing previews', label: 'Sharing title (og:title)', status: 'pass', detail: ogTitle } : { key: 'og:title', group: 'Sharing previews', label: 'Sharing title (og:title)', status: 'warn', detail: 'Not set; platforms guess from the page title.', fix: 'Add <meta property="og:title" content="…">.' })
  add(ogDesc ? { key: 'og:description', group: 'Sharing previews', label: 'Sharing text (og:description)', status: 'pass', detail: ogDesc } : { key: 'og:description', group: 'Sharing previews', label: 'Sharing text (og:description)', status: 'warn', detail: 'Not set.', fix: 'Add <meta property="og:description" content="…">.' })
  if (!ogImage) add({ key: 'og:image', group: 'Sharing previews', label: 'Sharing picture (og:image)', status: 'warn', detail: 'Not set: posts with your link show no picture.', fix: 'Add <meta property="og:image" content="https://…/share.jpg"> (1200 × 630 pixels works on all platforms).' })
  add(meta('twitter:card') ? { key: 'twitter:card', group: 'Sharing previews', label: 'X card', status: 'pass', detail: meta('twitter:card')! } : { key: 'twitter:card', group: 'Sharing previews', label: 'X card', status: 'info', detail: 'Not set; X uses a small preview.', fix: 'Optional: <meta name="twitter:card" content="summary_large_image"> for a large picture on X.' })

  const preview: SharePreview = { title: ogTitle ?? (title || null), description: ogDesc ?? desc, image: ogImage, imageOk: null, siteName: meta('og:site_name') ?? host, url: pageUrl }
  return { items, preview, ogImage, hasIconLink: !!(rel('icon') ?? rel('shortcut') ?? rel('apple-touch-icon')) }
}

/** Pure: reads robots.txt – is everything blocked for all crawlers, and which sitemaps it names. */
export function analyseRobots(text: string): { blocksAll: boolean; sitemaps: string[] } {
  const sitemaps: string[] = []
  let blocksAll = false
  let agents: string[] = []
  let inRules = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line)
    if (!m) continue
    const k = m[1].toLowerCase()
    const v = m[2].trim()
    if (k === 'sitemap') sitemaps.push(v)
    else if (k === 'user-agent') {
      if (inRules) agents = []
      inRules = false
      agents.push(v)
    } else if (k === 'disallow' || k === 'allow') {
      inRules = true
      if (k === 'disallow' && v === '/' && agents.includes('*')) blocksAll = true
    }
  }
  return { blocksAll, sitemaps }
}

function toRow(c: { id: string; websiteId: string; url: string; passed: number; warnings: number; problems: number; items: unknown; preview: unknown; error: string | null; createdAt: Date }): SeoCheckRow {
  return { id: c.id, websiteId: c.websiteId, url: c.url, passed: c.passed, warnings: c.warnings, problems: c.problems, items: (Array.isArray(c.items) ? c.items : []) as SeoItem[], preview: (c.preview ?? null) as SharePreview | null, error: c.error, createdAt: c.createdAt.toISOString() }
}

export async function marketingCheck(actor: Actor, req: { websiteId?: unknown } | undefined): Promise<SeoCheckResult> {
  const prisma = getPrisma()
  const site = await prisma.website.findUnique({ where: { id: String(req?.websiteId ?? '') } })
  if (!site || site.archivedAt) return { ok: false, error: 'Choose one of your websites (add it in Websites first).' }
  const items: SeoItem[] = []
  let preview: SharePreview | null = null
  let error: string | null = null
  let finalUrl = site.url
  try {
    const page = await get(site.url)
    finalUrl = page.url
    if (page.status !== 200) throw new Error(`The home page answered ${page.status}, so search engines cannot read it.`)
    if (!/html/i.test(page.type)) throw new Error(`The home page is not a web page (${page.type || 'no type'}).`)
    items.push(finalUrl.startsWith('https://') ? { key: 'https', group: 'Page basics', label: 'Secure address (https)', status: 'pass', detail: finalUrl } : { key: 'https', group: 'Page basics', label: 'Secure address (https)', status: 'fail', detail: 'The page is served without https.', fix: 'Turn on https at your host; browsers mark http pages as "Not secure" and search engines prefer https.' })
    const a = analysePage(page.body, finalUrl, page.headers)
    items.push(...a.items)
    preview = a.preview
    const origin = new URL(finalUrl).origin

    if (a.ogImage) {
      let ok = false
      let why = ''
      try {
        const img = await get(a.ogImage, false)
        ok = img.status === 200 && /^image\//i.test(img.type)
        why = img.status !== 200 ? `answered ${img.status}` : `is not a picture (${img.type || 'no type'})`
      } catch (e) {
        why = (e as Error).message
      }
      preview.imageOk = ok
      items.push(ok ? { key: 'og:image', group: 'Sharing previews', label: 'Sharing picture (og:image)', status: 'pass', detail: a.ogImage } : { key: 'og:image', group: 'Sharing previews', label: 'Sharing picture (og:image)', status: 'fail', detail: `The picture ${a.ogImage} ${why}.`, fix: 'Upload the picture and use its full https address in og:image.' })
    }

    let sitemaps: string[] = []
    try {
      const r = await get(`${origin}/robots.txt`)
      if (r.status === 200 && !/html/i.test(r.type)) {
        const rb = analyseRobots(r.body)
        sitemaps = rb.sitemaps
        items.push(rb.blocksAll ? { key: 'robots', group: 'Search engines', label: 'robots.txt', status: 'fail', detail: 'robots.txt blocks all search engines from the whole website (Disallow: /).', fix: 'Remove "Disallow: /" under "User-agent: *" (often left over from a test site).' } : { key: 'robots', group: 'Search engines', label: 'robots.txt', status: 'pass', detail: 'Found; search engines are allowed.' })
      } else items.push({ key: 'robots', group: 'Search engines', label: 'robots.txt', status: 'warn', detail: `No robots.txt (answer ${r.status}).`, fix: 'Add a robots.txt with "User-agent: *", "Allow: /" and a "Sitemap: https://…/sitemap.xml" line.' })
    } catch (e) {
      items.push({ key: 'robots', group: 'Search engines', label: 'robots.txt', status: 'warn', detail: (e as Error).message })
    }

    const smUrl = sitemaps[0] ?? `${origin}/sitemap.xml`
    try {
      const sm = await get(smUrl)
      const locs = (sm.body.match(/<loc>/gi) ?? []).length
      const ok = sm.status === 200 && /<(urlset|sitemapindex)\b/i.test(sm.body)
      items.push(ok ? { key: 'sitemap', group: 'Search engines', label: 'Sitemap', status: 'pass', detail: `${smUrl} lists ${locs} address(es).${sitemaps.length ? '' : ' (Not named in robots.txt.)'}` } : { key: 'sitemap', group: 'Search engines', label: 'Sitemap', status: 'warn', detail: `No sitemap at ${smUrl} (answer ${sm.status}).`, fix: 'Most site builders can create sitemap.xml; then name it in robots.txt and in Google Search Console.' })
    } catch (e) {
      items.push({ key: 'sitemap', group: 'Search engines', label: 'Sitemap', status: 'warn', detail: (e as Error).message })
    }

    if (a.hasIconLink) items.push({ key: 'icon', group: 'Page basics', label: 'Site icon', status: 'pass', detail: 'Set in the page.' })
    else {
      let ok = false
      try {
        const ic = await get(`${origin}/favicon.ico`, false)
        ok = ic.status === 200 && /image|octet/i.test(ic.type)
      } catch {
        ok = false
      }
      items.push(ok ? { key: 'icon', group: 'Page basics', label: 'Site icon', status: 'pass', detail: '/favicon.ico found.' } : { key: 'icon', group: 'Page basics', label: 'Site icon', status: 'warn', detail: 'No site icon.', fix: 'Add <link rel="icon" href="/icon.png">; browsers and search results show it.' })
    }
  } catch (e) {
    error = (e as Error).message
  }
  const count = (s: string): number => items.filter((i) => i.status === s).length
  const saved = await prisma.marketingCheck.create({ data: { websiteId: site.id, url: finalUrl, passed: count('pass'), warnings: count('warn'), problems: count('fail'), items: items as object[], preview: (preview ?? undefined) as object | undefined, error, createdById: actor.id } })
  await prisma.auditLog.create({ data: { actorId: actor.id, action: 'marketing.checked', details: { website: site.url, problems: saved.problems, warnings: saved.warnings, error } } })
  return { ok: true, check: toRow(saved) }
}

export async function marketingCheckHistory(req: { websiteId?: unknown } | undefined): Promise<SeoCheckRow[]> {
  const rows = await getPrisma().marketingCheck.findMany({ where: { websiteId: String(req?.websiteId ?? '') }, orderBy: { createdAt: 'desc' }, take: 10 })
  return rows.map(toRow)
}
