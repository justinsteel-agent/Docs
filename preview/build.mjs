// Builds the test page from the real chat code: node preview/build.mjs <output folder>
import { stripTypeScriptTypes } from 'node:module'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const root = new URL('../', import.meta.url), out = process.argv[2]
const read = p => readFileSync(new URL(p, root), 'utf8')
mkdirSync(out, { recursive: true })
for (const f of ['plan', 'chat', 'reader', 'crm']) writeFileSync(`${out}/${f}.js`, stripTypeScriptTypes(read(`src/${f}.ts`)).replace(/(from '\.\/\w+)\.ts'/g, "$1.js'"))
const packets = Object.fromEntries(['listing', 'listing-lead-paint', 'buyer-agency', 'buyer-offer'].map(p => [p, JSON.parse(read(`packets/${p}.json`))]))
// Account numbers and template IDs stay out of the page.
const { settings } = JSON.parse(read('tenants/steel-group.json'))
writeFileSync(`${out}/definitions.js`, `const packets = ${JSON.stringify(packets, null, 1)}
export const tenant = ${JSON.stringify({ tenantId: 'test', team: 'Test', settings, docusign: { accountId: '', baseUri: '', packets: {} } }, null, 1)}
export const getPacketDefinition = id => { if (!packets[id]) throw new Error('No such packet'); return structuredClone(packets[id]) }
`)
copyFileSync(new URL('preview/index.html', root), `${out}/index.html`)
