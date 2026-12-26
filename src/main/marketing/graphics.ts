import { BrowserWindow, dialog, nativeImage, type WebContents } from 'electron'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { GRAPHIC_SIZES, GRAPHIC_TEMPLATES, type GraphicInput, type GraphicResult, type GraphicSaveResult } from '../../shared/graphics'
import type { Actor } from '../auth/auth-service'
import { getPrisma } from '../database/client'

/**
 * Phase 18 step 6c: social media pictures from templates, drawn by Electron itself in a hidden window that
 * cannot run scripts or load anything from the internet. Free, offline; the picture is saved where you choose.
 */

const MAX_IMAGE = 8 * 1024 * 1024
const HEX = /^#[0-9a-f]{6}$/i
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const text = (v: unknown, max: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

type Clean = Required<Omit<GraphicInput, 'imagePath'>> & { w: number; h: number; image: string | null }

function clean(raw: GraphicInput | undefined): Clean | { error: string } {
  const size = GRAPHIC_SIZES.find((s) => s.key === raw?.size)
  if (!size) return { error: 'Choose a size.' }
  if (!GRAPHIC_TEMPLATES.some((t) => t.key === raw?.template)) return { error: 'Choose a template.' }
  const title = text(raw?.title, 90)
  if (!title) return { error: 'Enter a title.' }
  for (const k of ['background', 'text', 'accent'] as const) if (!HEX.test(String(raw?.[k] ?? ''))) return { error: 'Colours must look like #1e293b.' }
  let image: string | null = null
  if (raw?.imagePath) {
    const p = String(raw.imagePath)
    if (!isAbsolute(p)) return { error: 'Choose the picture again (full path needed).' }
    let buf: Buffer
    try {
      if (statSync(p).size > MAX_IMAGE) return { error: 'The picture is larger than 8 MB.' }
      buf = readFileSync(p)
    } catch {
      return { error: 'The picture file could not be read.' }
    }
    const png = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    const jpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
    if (!png && !jpg) return { error: 'Use a PNG or JPEG picture.' }
    image = `data:image/${png ? 'png' : 'jpeg'};base64,${buf.toString('base64')}`
  }
  return { template: raw!.template, size: raw!.size, title, subtitle: text(raw?.subtitle, 160), cta: text(raw?.cta, 30), badge: text(raw?.badge, 20), footer: text(raw?.footer, 60), background: raw!.background, text: raw!.text, accent: raw!.accent, w: size.w, h: size.h, image }
}

/** Pure: the template as a self-contained page (no scripts, nothing loaded from outside). */
export function graphicHtml(c: Clean): string {
  const u = Math.min(c.w, c.h) / 100 // 1 unit = 1% of the short side
  const tall = c.h > c.w * 1.2
  const wide = c.w > c.h * 2
  const t = (v: number): string => `${Math.round(v * u)}px`
  const titleSize = wide ? 13 : tall ? 10 : 9.5
  const img = c.image ? `<div class="img" style="background-image:url('${c.image}')"></div>` : ''
  const badge = c.badge ? `<div class="badge">${esc(c.badge)}</div>` : ''
  const cta = c.cta ? `<div class="cta">${esc(c.cta)}</div>` : ''
  const sub = c.subtitle ? `<div class="sub">${esc(c.subtitle)}</div>` : ''
  const foot = c.footer ? `<div class="foot">${esc(c.footer)}</div>` : ''
  const body = `${badge}<div class="title">${esc(c.title)}</div>${sub}${cta}${foot}`
  let layout = ''
  let extra = ''
  if (c.template === 'split' && c.image) {
    layout = `<div class="split">${img}<div class="text">${body}</div></div>`
    extra = `.split{display:flex;flex-direction:${tall ? 'column' : 'row'};height:100%}.split .img{flex:1}.split .text{flex:1;display:flex;flex-direction:column;justify-content:center;padding:${t(7)}}`
  } else if (c.template === 'minimal') {
    layout = `<div class="text">${body}</div>${c.image ? `<div class="corner">${img}</div>` : ''}`
    extra = `.text{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:${t(10)}}.title{font-weight:300}.corner{position:absolute;right:${t(6)};bottom:${t(6)};width:${t(22)};height:${t(22)}}.corner .img{width:100%;height:100%;border-radius:${t(3)}}`
  } else {
    // bold / offer (and split without a picture)
    layout = `${c.image ? `<div class="bg">${img}</div>` : ''}<div class="text">${body}</div>`
    extra = `.bg{position:absolute;inset:0;opacity:.28}.bg .img{width:100%;height:100%}.text{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:${c.template === 'offer' ? 'center' : 'flex-start'};text-align:${c.template === 'offer' ? 'center' : 'left'};padding:${t(8)}}`
  }
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
*{box-sizing:border-box;margin:0}
html,body{width:${c.w}px;height:${c.h}px;overflow:hidden}
body{position:relative;background:${c.background};color:${c.text};font-family:"Segoe UI",Arial,sans-serif}
.img{background-size:cover;background-position:center}
.title{font-size:${t(titleSize)};font-weight:800;line-height:1.08;letter-spacing:-.01em;overflow-wrap:anywhere}
.sub{margin-top:${t(3)};font-size:${t(wide ? 6 : 4.6)};line-height:1.3;opacity:.9}
.badge{display:inline-block;align-self:${c.template === 'offer' ? 'center' : 'flex-start'};margin-bottom:${t(3)};padding:${t(1.2)} ${t(2.6)};border-radius:${t(1.5)};background:${c.accent};color:${c.background};font-weight:800;font-size:${t(wide ? 6 : 4.2)}}
.cta{display:inline-block;align-self:${c.template === 'offer' ? 'center' : 'flex-start'};margin-top:${t(4.5)};padding:${t(1.8)} ${t(4)};border-radius:${t(6)};background:${c.accent};color:${c.background};font-weight:700;font-size:${t(wide ? 6 : 4.2)}}
.foot{margin-top:${t(4)};font-size:${t(wide ? 5 : 3.4)};opacity:.75}
${extra}
</style></head><body>${layout}</body></html>`
}

/** Draws the page in a hidden, script-free window and returns a PNG of exactly the chosen size. */
async function draw(c: Clean): Promise<Buffer> {
  const win = new BrowserWindow({
    show: false,
    width: c.w,
    height: c.h,
    useContentSize: true,
    frame: false,
    enableLargerThanScreen: true,
    webPreferences: { offscreen: true, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'ddcc-graphics', spellcheck: false }
  })
  try {
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.setZoomFactor(1)
    await win.loadURL(`data:text/html;base64,${Buffer.from(graphicHtml(c)).toString('base64')}`)
    await new Promise((r) => setTimeout(r, 250))
    let img = await win.webContents.capturePage({ x: 0, y: 0, width: c.w, height: c.h })
    const s = img.getSize()
    if (s.width !== c.w || s.height !== c.h) img = nativeImage.createFromBuffer(img.toPNG()).resize({ width: c.w, height: c.h, quality: 'best' })
    return img.toPNG()
  } finally {
    win.destroy()
  }
}

export async function renderGraphic(raw: GraphicInput | undefined): Promise<GraphicResult> {
  const c = clean(raw)
  if ('error' in c) return { ok: false, error: c.error }
  try {
    const png = await draw(c)
    return { ok: true, png: `data:image/png;base64,${png.toString('base64')}`, width: c.w, height: c.h }
  } catch (e) {
    return { ok: false, error: `The picture could not be drawn (${e instanceof Error ? e.message : String(e)}).` }
  }
}

export async function saveGraphic(actor: Actor, sender: WebContents, raw: GraphicInput | undefined): Promise<GraphicSaveResult> {
  const c = clean(raw)
  if ('error' in c) return { ok: false, error: c.error }
  let path = process.env['DDCC_SMOKE_TEST'] === '1' ? process.env['DDCC_TEST_SAVE_PATH'] : undefined
  if (!path) {
    const name = c.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'picture'
    const opts = { title: 'Save picture', defaultPath: `${name}-${c.w}x${c.h}.png`, filters: [{ name: 'PNG picture', extensions: ['png'] }] }
    const win = BrowserWindow.fromWebContents(sender)
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return { ok: false, error: 'Cancelled.', cancelled: true }
    path = r.filePath
  }
  let png: Buffer
  try {
    png = await draw(c)
  } catch (e) {
    return { ok: false, error: `The picture could not be drawn (${e instanceof Error ? e.message : String(e)}).` }
  }
  writeFileSync(path, png)
  await getPrisma().auditLog.create({ data: { actorId: actor.id, action: 'graphic.saved', details: { size: c.size, template: c.template, bytes: png.length } } })
  return { ok: true, path, bytes: png.length }
}

export async function pickGraphicImage(sender: WebContents): Promise<string | null> {
  const win = BrowserWindow.fromWebContents(sender)
  const opts = { title: 'Choose a picture', properties: ['openFile' as const], filters: [{ name: 'Pictures (PNG, JPEG)', extensions: ['png', 'jpg', 'jpeg'] }] }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return r.canceled ? null : (r.filePaths[0] ?? null)
}
