/** Phase 18 step 6c: social media pictures made on this computer from templates (no online service, free). */

export const GRAPHIC_SIZES = [
  { key: 'share', label: 'Link preview / Facebook / LinkedIn (1200 × 630)', w: 1200, h: 630 },
  { key: 'square', label: 'Instagram / Facebook post (1080 × 1080)', w: 1080, h: 1080 },
  { key: 'portrait', label: 'Instagram portrait post (1080 × 1350)', w: 1080, h: 1350 },
  { key: 'story', label: 'Story / Reel / TikTok cover (1080 × 1920)', w: 1080, h: 1920 },
  { key: 'banner', label: 'X header (1500 × 500)', w: 1500, h: 500 },
  { key: 'pin', label: 'Pinterest pin (1000 × 1500)', w: 1000, h: 1500 }
] as const
export type GraphicSize = (typeof GRAPHIC_SIZES)[number]['key']

export const GRAPHIC_TEMPLATES = [
  { key: 'bold', label: 'Bold – big title on a colour' },
  { key: 'split', label: 'Split – picture on one side, text on the other' },
  { key: 'offer', label: 'Offer – badge, title and button' },
  { key: 'minimal', label: 'Minimal – light, lots of space' }
] as const
export type GraphicTemplate = (typeof GRAPHIC_TEMPLATES)[number]['key']

export interface GraphicInput {
  template: GraphicTemplate
  size: GraphicSize
  title: string
  subtitle?: string
  /** Button or call to action, e.g. "Order now". */
  cta?: string
  /** Small badge, e.g. "20% OFF". */
  badge?: string
  /** Website address shown at the bottom. */
  footer?: string
  /** #rrggbb colours. */
  background: string
  text: string
  accent: string
  /** Absolute path of a PNG or JPEG on this computer (optional). */
  imagePath?: string
}

export type GraphicResult = { ok: true; png: string; width: number; height: number } | { ok: false; error: string }
export type GraphicSaveResult = { ok: true; path: string; bytes: number } | { ok: false; error: string; cancelled?: boolean }
