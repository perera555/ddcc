/**
 * The Marketing part (Phase 18). Not built yet: this page only says what it will contain and the rules it will
 * follow. Nothing here works yet, and nothing pretends to.
 */
const PLANNED: string[] = [
  'Products to promote: pick projects and websites; name, description, features, logo and screenshots collected automatically',
  'Campaigns: audience, platform, content, schedule, budget, status, campaign calendar',
  'Content studio: posts, captions, hashtags, emails, video scripts, launch and offer texts, several languages; edit and approve',
  'Graphics: posters, banners and social images from templates, made with local tools',
  'Website marketing checks: titles and descriptions (SEO), sitemap, robots.txt, social sharing previews',
  'Social accounts through the platforms\u2019 official sign-in (Facebook, Instagram, LinkedIn, YouTube, X, TikTok, Pinterest, WhatsApp Business)',
  'Scheduling and publishing \u2013 only after an administrator approves',
  'Analytics with real data only (Google Analytics, Search Console, platform insights)',
  'Paid adverts: prepared here; launched or raised only after approval, with the cost shown first',
  'Product launch workflow: project \u2192 selling points \u2192 content \u2192 graphics \u2192 campaigns \u2192 approve \u2192 monitor'
]

const RULES: string[] = [
  'No money is spent, no advert launched and no budget raised without your approval, with the cost shown first.',
  'Nothing is published and no bulk message sent without administrator approval.',
  'Social media passwords are never asked for or stored: official sign-in only, tokens stored encrypted.',
  'Only real figures from connected platforms or your own tracking are shown.',
  'Paid services, subscriptions and API limits are clearly marked. No promise of free boosting.'
]

export default function MarketingPanel() {
  return (
    <section className="w-full max-w-6xl space-y-4" data-testid="marketing-panel">
      <div className="rounded-lg border border-amber-700/60 bg-amber-950/30 p-4">
        <h2 className="text-lg font-semibold">Marketing &amp; promotion centre</h2>
        <p className="mt-1 text-sm text-amber-200" data-testid="marketing-status">
          Not built yet. Planned as Phase 18, after the other parts are finished. Nothing on this page works yet.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
          <h3 className="mb-2 text-sm font-semibold">What it will contain</h3>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-300">
            {PLANNED.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ol>
        </div>
        <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
          <h3 className="mb-2 text-sm font-semibold">Rules it will follow (from your plan)</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-300">
            {RULES.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}
