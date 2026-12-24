// Collects third-party licence notices for everything DDCC ships, into build/THIRD-PARTY-NOTICES.txt.
// Automated collection does NOT guarantee legal clearance: items marked REVIEW need a human check.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))
const REVIEW = /(^|[^L])GPL|LGPL|AGPL|SSPL|EUPL|MPL|CC-BY-NC|UNKNOWN|UNLICENSED|SEE LICENSE/i

function licenceText(dir) {
  if (!existsSync(dir)) return null
  const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying|notice)(\.|$|-)/i.test(f))
  return file ? readFileSync(join(dir, file), 'utf8').trim() : null
}

// Production npm packages (not dev-only), as installed.
const packages = Object.entries(lock.packages)
  // `devOptional` = only needed by dev tools (e.g. the Prisma CLI as an optional peer): not shipped.
  .filter(([path, info]) => path.startsWith('node_modules/') && !info.dev && !info.devOptional && existsSync(join(root, path)))
  .map(([path, info]) => {
    const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
    const pkg = JSON.parse(readFileSync(join(root, path, 'package.json'), 'utf8'))
    const text = licenceText(join(root, path))
    let licence = String(info.license ?? pkg.license ?? 'UNKNOWN')
    // No licence field, but the licence file is the standard MIT text (e.g. ssh2): say so, from the file.
    if (licence === 'UNKNOWN' && text && /Permission is hereby granted, free of charge/.test(text) && /THE SOFTWARE IS PROVIDED "AS IS"/.test(text)) licence = 'MIT (from its licence file)'
    return { name, version: info.version ?? pkg.version, licence, text }
  })
  .sort((a, b) => a.name.localeCompare(b.name))

// Native libraries inside the bundled PostgreSQL build (no licence files are shipped with them).
const NATIVE = [
  ['PostgreSQL 18.7', 'PostgreSQL Licence (permissive)', false],
  ['OpenSSL 3 (libcrypto, libssl)', 'Apache-2.0', false],
  ['ICU 77 (icu*.dll)', 'Unicode-3.0 (permissive)', false],
  ['curl (libcurl.dll)', 'curl licence (MIT-style)', false],
  ['zlib (zlib1.dll)', 'Zlib', false],
  ['LZ4 (liblz4.dll)', 'BSD-2-Clause', false],
  ['Zstandard (libzstd.dll)', 'BSD-3-Clause', false],
  ['libxml2 / libxslt', 'MIT', false],
  ['GNU libiconv (libiconv-2.dll)', 'LGPL-2.1-or-later (dynamically linked)', true],
  ['GNU gettext libintl (libintl-9.dll)', 'LGPL-2.1-or-later (dynamically linked)', true],
  ['wxWidgets (wx*.dll, used by bundled GUI tools only)', 'wxWindows Library Licence', true]
]

const POSTGRESQL_LICENCE = `PostgreSQL Database Management System
(formerly known as Postgres, then as Postgres95)

Portions Copyright (c) 1996-2025, The PostgreSQL Global Development Group
Portions Copyright (c) 1994, The Regents of the University of California

Permission to use, copy, modify, and distribute this software and its documentation for any purpose,
without fee, and without a written agreement is hereby granted, provided that the above copyright
notice and this paragraph and the following two paragraphs appear in all copies.

IN NO EVENT SHALL THE UNIVERSITY OF CALIFORNIA BE LIABLE TO ANY PARTY FOR DIRECT, INDIRECT, SPECIAL,
INCIDENTAL, OR CONSEQUENTIAL DAMAGES, INCLUDING LOST PROFITS, ARISING OUT OF THE USE OF THIS SOFTWARE
AND ITS DOCUMENTATION, EVEN IF THE UNIVERSITY OF CALIFORNIA HAS BEEN ADVISED OF THE POSSIBILITY OF
SUCH DAMAGE.

THE UNIVERSITY OF CALIFORNIA SPECIFICALLY DISCLAIMS ANY WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE. THE SOFTWARE PROVIDED
HEREUNDER IS ON AN "AS IS" BASIS, AND THE UNIVERSITY OF CALIFORNIA HAS NO OBLIGATIONS TO PROVIDE
MAINTENANCE, SUPPORT, UPDATES, ENHANCEMENTS, OR MODIFICATIONS.`

const line = '='.repeat(78)
let out = `DDCC – THIRD-PARTY NOTICES
Generated ${new Date().toISOString().slice(0, 10)} by scripts/licences.mjs

DDCC includes the third-party software listed below. Each component remains under its own licence.
This list was collected automatically and does not by itself guarantee legal clearance.

Electron and Chromium: their licences are installed next to DDCC.exe as LICENSE.electron.txt and
LICENSES.chromium.html.

${line}
BUNDLED POSTGRESQL AND ITS NATIVE LIBRARIES
${line}
${NATIVE.map(([n, l]) => `- ${n}: ${l}`).join('\n')}

The LGPL libraries are used unmodified as separate DLLs. Their source code is available from
https://www.gnu.org/software/libiconv/ and https://www.gnu.org/software/gettext/.

${POSTGRESQL_LICENCE}

${line}
NPM PACKAGES (${packages.length})
${line}
`
for (const p of packages) {
  out += `\n${p.name} ${p.version} — ${p.licence}\n`
  out += p.text ? `${p.text}\n` : '(no licence file shipped with this package)\n'
  out += `${'-'.repeat(78)}\n`
}
writeFileSync(join(root, 'build', 'THIRD-PARTY-NOTICES.txt'), out)

// Summary for the developer.
const byLicence = {}
for (const p of packages) byLicence[p.licence] = (byLicence[p.licence] ?? 0) + 1
console.log(`Wrote build/THIRD-PARTY-NOTICES.txt: ${packages.length} npm packages + ${NATIVE.length} native libraries`)
console.log('Licences:', Object.entries(byLicence).map(([l, n]) => `${l} ×${n}`).join(', '))
const review = [
  ...packages.filter((p) => REVIEW.test(p.licence) || !p.text).map((p) => `${p.name} (${p.licence}${p.text ? '' : ', no licence file'})`),
  ...NATIVE.filter(([, , r]) => r).map(([n, l]) => `${n} (${l})`)
]
console.log(review.length ? `REVIEW needed:\n  - ${review.join('\n  - ')}` : 'Nothing flagged for review.')
