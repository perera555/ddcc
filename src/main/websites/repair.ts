import type { FindingRow, SeverityKey } from '../../shared/security'
import type { RepairPlan, RepairStep, SiteCheckSummary } from '../../shared/websites'

/**
 * Repair mode: turns the findings of the latest website check into prepared fixes, with the exact
 * settings for the site's hosting. Pure text: DDCC never applies these to a live site. The administrator
 * applies them (after reviewing) and presses "Check again" to verify.
 */

const ORDER: SeverityKey[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO']
const worst = (fs: FindingRow[]): SeverityKey => ORDER.find((o) => fs.some((f) => f.severity === o)) ?? 'INFO'

type Header = [name: string, value: string]

/** Header snippet in the format the hosting understands. */
export function headerSnippet(hosting: string | null, headers: Header[]): { label: string; file: string; code: string } {
  const h = (hosting ?? '').toLowerCase()
  if (h.includes('vercel')) {
    const json = { headers: [{ source: '/(.*)', headers: headers.map(([key, value]) => ({ key, value })) }] }
    return { label: 'Add to vercel.json in the project root (merge with an existing "headers" list), then redeploy', file: 'vercel.json', code: JSON.stringify(json, null, 2) }
  }
  if (h.includes('netlify') || h.includes('cloudflare')) {
    return {
      label: `Create or extend the _headers file in the folder that is published (for example public/ or dist/), then redeploy${h.includes('cloudflare') ? '. For a site behind Cloudflare that is not on Pages, add the same headers with a Transform Rule (Rules › Transform Rules › Modify Response Header)' : ''}`,
      file: '_headers',
      code: `/*\n${headers.map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`
    }
  }
  if (h.includes('shared')) {
    return {
      label: 'Add to the .htaccess file in the site root (Apache, most shared hosting); keep a copy of the old file first',
      file: '.htaccess',
      code: `<IfModule mod_headers.c>\n${headers.map(([k, v]) => `  Header always set ${k} "${v.replace(/"/g, '\\"')}"`).join('\n')}\n</IfModule>\n`
    }
  }
  if (h.includes('github')) {
    return {
      label: 'GitHub Pages cannot send custom headers. Either put the site behind Cloudflare and add these with a Transform Rule, or move hosting. A CSP can also go into a <meta http-equiv="Content-Security-Policy"> tag',
      file: 'Cloudflare Transform Rule',
      code: headers.map(([k, v]) => `${k}: ${v}`).join('\n')
    }
  }
  // VPS, this computer, other or unknown: nginx (most common), with Apache as an alternative.
  return {
    label: 'nginx: add inside the server { } block of the site, then run "nginx -t" and reload. Apache alternative below',
    file: 'nginx site config',
    code: `${headers.map(([k, v]) => `add_header ${k} "${v.replace(/"/g, '\\"')}" always;`).join('\n')}\n\n# Apache (.htaccess or VirtualHost):\n${headers.map(([k, v]) => `# Header always set ${k} "${v.replace(/"/g, '\\"')}"`).join('\n')}\n`
  }
}

function redirectSnippet(hosting: string | null): { label: string; file: string; code: string } | null {
  const h = (hosting ?? '').toLowerCase()
  if (h.includes('vercel') || h.includes('netlify') || h.includes('github')) return null
  if (h.includes('cloudflare')) return { label: 'Cloudflare dashboard', file: 'SSL/TLS › Edge Certificates', code: 'Always Use HTTPS: On\nAutomatic HTTPS Rewrites: On' }
  if (h.includes('shared')) return { label: 'Add near the top of .htaccess (Apache)', file: '.htaccess', code: 'RewriteEngine On\nRewriteCond %{HTTPS} off\nRewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]\n' }
  return { label: 'nginx: a server block for port 80 that sends everything to https', file: 'nginx site config', code: 'server {\n  listen 80;\n  server_name example.com www.example.com;\n  return 301 https://$host$request_uri;\n}\n' }
}

const caIssuer = (issuer: string | null | undefined): string => {
  const i = (issuer ?? '').toLowerCase()
  if (/^(r\d+|e\d+)$/.test(i) || i.includes("let's encrypt") || i.includes('lets encrypt')) return 'letsencrypt.org'
  if (i.includes('google') || /^w[er]\d/.test(i) || i.startsWith('gts')) return 'pki.goog'
  if (i.includes('sectigo') || i.includes('comodo')) return 'sectigo.com'
  if (i.includes('digicert')) return 'digicert.com'
  if (i.includes('amazon')) return 'amazon.com'
  if (i.includes('globalsign')) return 'globalsign.com'
  if (i.includes('zerossl')) return 'sectigo.com'
  return 'letsencrypt.org'
}

export function buildRepairPlan(site: { id: string; name: string; url: string; hosting: string | null }, checkedAt: Date | null, summary: SiteCheckSummary | null, findings: FindingRow[]): RepairPlan {
  const steps: RepairStep[] = []
  const used = new Set<string>()
  const take = (pred: (f: FindingRow) => boolean): FindingRow[] => {
    const fs = findings.filter((f) => !used.has(f.id) && pred(f))
    for (const f of fs) used.add(f.id)
    return fs
  }
  const push = (fs: FindingRow[], s: Omit<RepairStep, 'fixes' | 'severity'>): void => {
    if (fs.length) steps.push({ ...s, severity: worst(fs), fixes: fs.map((f) => f.title) })
  }
  const host = site.hosting ?? 'your hosting'
  const domain = summary?.domain?.domain ?? summary?.dns?.domain ?? new URL(site.url).hostname

  // Availability first.
  push(take((f) => ['site-down', 'site-error', 'site-4xx', 'dns-no-address', 'tls-handshake'].includes(f.rule)), {
    key: 'availability',
    title: 'Get the site answering again',
    why: 'Visitors cannot use the site.',
    steps: [
      `Open the ${host} dashboard and look at the latest deployment and its logs.`,
      'If a deployment just failed, roll back to the last working one.',
      'Check the domain still points to the hosting (DNS A/AAAA or CNAME records) and the certificate is valid.',
      'Press "Check again" in DDCC when it is fixed.'
    ],
    snippet: null,
    where: host
  })

  // HTTPS.
  const httpsFs = take((f) => ['no-https', 'no-https-redirect', 'https-downgrade'].includes(f.rule))
  push(httpsFs, {
    key: 'https',
    title: 'Always use HTTPS',
    why: 'On plain http, passwords and data can be read or changed on the way.',
    steps: [
      httpsFs.some((f) => f.rule === 'no-https') ? `Turn on HTTPS for the site at ${host} (free certificates, e.g. Let's Encrypt, are offered by almost every host), then change the address in DDCC to https.` : `Make every http:// address redirect (301) to the same https:// address.`,
      ...(httpsFs.some((f) => f.rule === 'https-downgrade') ? ['Remove the redirect rule that sends https visitors back to http.'] : []),
      ...(/vercel|netlify|github/i.test(site.hosting ?? '') ? [`${site.hosting} redirects to HTTPS by itself once the custom domain has a certificate: check the domain settings there ("Enforce HTTPS" on GitHub Pages).`] : [])
    ],
    snippet: redirectSnippet(site.hosting),
    where: host
  })

  // Certificate.
  const sslFs = take((f) => f.rule.startsWith('ssl-') || f.rule === 'tls-old')
  push(sslFs, {
    key: 'certificate',
    title: sslFs.some((f) => f.rule === 'ssl-expiring') && sslFs.length === 1 ? 'Renew the SSL certificate' : 'Fix the SSL certificate',
    why: 'Browsers show a full-page warning when the certificate is invalid or expired.',
    steps: [
      /vercel|netlify|cloudflare|github/i.test(site.hosting ?? '')
        ? `${site.hosting} renews certificates by itself. Open the domain settings there and check the domain is verified and DNS still points to ${site.hosting}; renewal fails silently when it does not.`
        : 'On a server with Let\'s Encrypt: run "sudo certbot renew --dry-run" to see why renewal fails, then "sudo certbot renew" and reload the web server.',
      ...(sslFs.some((f) => f.rule === 'ssl-name-mismatch') ? [`The certificate does not cover ${new URL(site.url).hostname}: issue one that includes this exact name (and www if used).`] : []),
      ...(sslFs.some((f) => /unable_to_verify_leaf|unable_to_get_issuer/.test(f.rule)) ? ['Install the full chain (fullchain.pem), not only the site certificate.'] : []),
      ...(sslFs.some((f) => f.rule === 'tls-old') ? ['Turn off TLS 1.0 and 1.1.'] : [])
    ],
    snippet: sslFs.some((f) => f.rule === 'tls-old') && !/vercel|netlify|cloudflare|github/i.test(site.hosting ?? '') ? { label: 'nginx: only modern TLS', file: 'nginx site config', code: 'ssl_protocols TLSv1.2 TLSv1.3;\n' } : null,
    where: host
  })

  // Security headers: one combined change.
  const hdrFs = take((f) => ['hsts-missing', 'hsts-short', 'csp-missing', 'nosniff-missing', 'clickjacking', 'referrer-missing', 'referrer-unsafe', 'permissions-missing'].includes(f.rule))
  if (hdrFs.length) {
    const has = (r: string): boolean => hdrFs.some((f) => f.rule === r)
    const headers: Header[] = []
    if (has('hsts-missing') || has('hsts-short')) headers.push(['Strict-Transport-Security', 'max-age=31536000; includeSubDomains'])
    if (has('csp-missing')) headers.push(['Content-Security-Policy-Report-Only', "default-src 'self'; img-src 'self' data: https:; frame-ancestors 'self'"])
    if (has('nosniff-missing')) headers.push(['X-Content-Type-Options', 'nosniff'])
    if (has('clickjacking')) headers.push(['X-Frame-Options', 'SAMEORIGIN'])
    if (has('referrer-missing') || has('referrer-unsafe')) headers.push(['Referrer-Policy', 'strict-origin-when-cross-origin'])
    if (has('permissions-missing')) headers.push(['Permissions-Policy', 'camera=(), microphone=(), geolocation=()'])
    push(hdrFs, {
      key: 'headers',
      title: `Send ${headers.length} missing security header(s)`,
      why: 'These headers tell browsers to block common attacks (cross-site scripting, clickjacking, downgrade to http).',
      steps: [
        'Add the settings below, deploy, then press "Check again".',
        ...(has('hsts-missing') ? ['HSTS: only add "includeSubDomains" if every subdomain works over https.'] : []),
        ...(has('csp-missing')
          ? ['The Content Security Policy starts in report-only mode, so nothing breaks: open the site with the browser console (F12) and note what it reports, add those sources, then rename the header to Content-Security-Policy.']
          : [])
      ],
      snippet: headerSnippet(site.hosting, headers),
      where: host
    })
  }

  push(take((f) => f.rule === 'csp-unsafe-inline'), {
    key: 'csp-inline',
    title: "Remove 'unsafe-inline' from the script policy",
    why: 'Inline scripts allowed by the policy are exactly what cross-site scripting uses.',
    steps: ['Move inline <script> code into .js files, or give each inline script a nonce or hash.', "Then remove 'unsafe-inline' from script-src and check again."],
    snippet: null,
    where: 'the site code'
  })

  push(take((f) => f.rule.startsWith('version-')), {
    key: 'versions',
    title: 'Hide server software versions',
    why: 'Version numbers let attackers look up known holes for that exact version.',
    steps: ['Use the setting that matches the software named in the finding, then reload it.'],
    snippet: { label: 'Common settings', file: 'server / app config', code: '# nginx (http block)\nserver_tokens off;\n\n# PHP (php.ini)\nexpose_php = Off\n\n# Apache (httpd.conf)\nServerTokens Prod\nServerSignature Off\n\n// Node / Express\napp.disable("x-powered-by")\n' },
    where: 'the server or app'
  })

  const cookieFs = take((f) => f.rule.startsWith('cookie-'))
  push(cookieFs, {
    key: 'cookies',
    title: `Add safety flags to ${cookieFs.length} cookie(s)`,
    why: 'HttpOnly stops scripts reading the cookie, Secure keeps it off plain http, SameSite helps against cross-site request forgery.',
    steps: ['Find where the app sets these cookies (login/session code or framework settings) and add the flags.', 'Session cookies need all three.'],
    snippet: { label: 'Example cookie with all flags', file: 'Set-Cookie', code: 'Set-Cookie: session=…; Path=/; Secure; HttpOnly; SameSite=Lax\n\n// Express example\nres.cookie("session", value, { secure: true, httpOnly: true, sameSite: "lax" })\n' },
    where: 'the site code'
  })

  // Domain.
  const domFs = take((f) => ['domain-expired', 'domain-expiring', 'domain-redemption'].includes(f.rule))
  push(domFs, {
    key: 'domain',
    title: `Renew the domain ${domain}`,
    why: 'When a domain expires the site and email stop working, and someone else can register it.',
    steps: [`Sign in at the registrar${summary?.domain?.registrar ? ` (${summary.domain.registrar})` : ''} and renew ${domain}.`, 'Turn on auto-renew and check the payment card on file is still valid.'],
    snippet: null,
    where: summary?.domain?.registrar ?? 'the domain registrar'
  })
  push(take((f) => f.rule === 'domain-unlocked'), {
    key: 'domain-lock',
    title: 'Turn on the domain transfer lock',
    why: 'The lock stops the domain being moved to another registrar without you.',
    steps: [`At the registrar${summary?.domain?.registrar ? ` (${summary.domain.registrar})` : ''}, turn on "Transfer lock" / "Registrar lock" for ${domain}.`, 'Make sure the registrar account has two-step sign-in.'],
    snippet: null,
    where: summary?.domain?.registrar ?? 'the domain registrar'
  })

  // DNS / email.
  const mail = (summary?.dns?.records?.MX?.length ?? 0) > 0
  push(take((f) => f.rule.startsWith('spf-')), {
    key: 'spf',
    title: 'Fix the SPF record (who may send email for the domain)',
    why: 'Without a strict SPF record anyone can send email that looks like it comes from your domain.',
    steps: [mail ? 'Add (or change) one TXT record on the domain listing your email provider; the provider\'s help page gives the exact "include:" value.' : 'The domain does not receive email: publish a record that says no server may send mail for it.', 'Only one SPF record may exist per domain.'],
    snippet: { label: `DNS TXT record at ${domain}`, file: 'DNS', code: mail ? `${domain}.  TXT  "v=spf1 include:<your email provider> -all"` : `${domain}.  TXT  "v=spf1 -all"` },
    where: 'the DNS provider'
  })
  push(take((f) => f.rule.startsWith('dmarc-')), {
    key: 'dmarc',
    title: 'Add a DMARC policy',
    why: 'DMARC tells receiving mail servers to reject email that fakes your domain.',
    steps: ['Add the TXT record below. If you send email from the domain, start with p=none for a few weeks, read the reports, then move to quarantine and reject.'],
    snippet: { label: `DNS TXT record at _dmarc.${domain}`, file: 'DNS', code: `_dmarc.${domain}.  TXT  "v=DMARC1; p=${mail ? 'quarantine' : 'reject'}; rua=mailto:dmarc@${domain}"` },
    where: 'the DNS provider'
  })
  push(take((f) => f.rule === 'caa-missing'), {
    key: 'caa',
    title: 'Limit who may issue certificates (CAA)',
    why: 'A CAA record stops other certificate authorities issuing certificates for your domain.',
    steps: [`Add the record below. It allows the authority that issued the current certificate${summary?.ssl?.issuer ? ` (${summary.ssl.issuer})` : ''}; add a line for any other one you use (hosting platforms may use more than one).`],
    snippet: { label: `DNS CAA record at ${domain}`, file: 'DNS', code: `${domain}.  CAA  0 issue "${caIssuer(summary?.ssl?.issuer)}"` },
    where: 'the DNS provider'
  })
  push(take((f) => f.rule.startsWith('dns-changed-')), {
    key: 'dns-review',
    title: 'Confirm the DNS change was yours',
    why: 'Unexpected DNS changes can send visitors or email to someone else.',
    steps: [
      'If you or your hosting made this change: nothing to do; it is no longer reported after the next check.',
      'If not: sign in to the DNS provider and registrar now, change the passwords, turn on two-step sign-in and put the old records back.'
    ],
    snippet: null,
    where: 'the DNS provider'
  })
  push(take((f) => f.rule === 'slow'), {
    key: 'speed',
    title: 'Make the site answer faster',
    why: 'Slow pages lose visitors and can be a sign of an overloaded server.',
    steps: ['Turn on caching / a CDN at the hosting.', 'Look at the server load and slow database queries.', 'Compress and resize large images.'],
    snippet: null,
    where: host
  })

  // Everything else: the finding's own advice.
  for (const f of findings.filter((x) => !used.has(x.id))) {
    steps.push({ key: `other-${f.rule}`, title: f.title, severity: f.severity, fixes: [f.title], why: f.evidence ?? '', steps: [f.recommendation ?? 'See the finding.'], snippet: null, where: host })
  }

  steps.sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity))
  return { websiteId: site.id, name: site.name, url: site.url, hosting: site.hosting, checkedAt: checkedAt?.toISOString() ?? null, steps }
}
