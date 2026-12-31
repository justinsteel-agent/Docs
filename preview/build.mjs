// Builds the test page from the real chat code: node preview/build.mjs <output folder> <folder of blank form pictures>
// The pictures are SCAR's and KW's forms, so they stay out of this repository. Each is named <form>-<page>.png.
import { stripTypeScriptTypes } from 'node:module'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
const root = new URL('../', import.meta.url), [, , out, pictures] = process.argv
const read = p => readFileSync(new URL(p, root), 'utf8')
mkdirSync(out, { recursive: true })
for (const f of ['plan', 'chat', 'reader', 'docusign', 'draft', 'docusign-connector', 'county', 'preview']) writeFileSync(`${out}/${f}.js`, stripTypeScriptTypes(read(`src/${f}.ts`)).replace(/(from '\.\/[\w-]+)\.ts'/g, "$1.js'"))
const packets = Object.fromEntries(['listing', 'listing-lead-paint', 'buyer-agency', 'buyer-offer', 'offer-lead-paint'].map(p => [p, JSON.parse(read(`packets/${p}.json`))]))
// Holds the DocuSign account number and template IDs, so the page must stay private. There are no keys or passwords in it.
const tenant = JSON.parse(read('tenants/steel-group.json'))
writeFileSync(`${out}/definitions.js`, `const packets = ${JSON.stringify(packets, null, 1)}
export const tenant = ${JSON.stringify(tenant, null, 1)}
export const getPacketDefinition = id => { if (!packets[id]) throw new Error('No such packet'); return structuredClone(packets[id]) }
`)
const files = readdirSync(pictures), blanks = {}
mkdirSync(`${out}/forms`, { recursive: true })
for (const [id, setup] of Object.entries(tenant.docusign.packets)) for (const [key, name] of Object.entries(setup.documents ?? {})) {
  const images = files.filter(f => f.replace(/-\d+\.png$/, '') === key).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  if (!images.length) throw new Error(`No picture of ${name}`)
  for (const f of images) copyFileSync(`${pictures}/${f}`, `${out}/forms/${f}`)
  blanks[name] = { title: packets[id].documents.find(d => d.key === key).title, images: images.map(f => `forms/${f}`) }
}
writeFileSync(`${out}/blanks.js`, `export const blanks = ${JSON.stringify(blanks, null, 1)}\n`)
copyFileSync(new URL('preview/index.html', root), `${out}/index.html`)
