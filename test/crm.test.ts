import { test } from 'node:test'
import assert from 'node:assert/strict'
import { steelGroup } from '../src/definitions.ts'
import { newSession } from '../src/chat.ts'
import { matches, talk } from '../src/crm.ts'

const tenant = steelGroup()
const start = () => newSession({ name: 'TEST Agent', email: 'agent@example.com', phone: '(843) 555-0100' }, '2026-12-31')
const person = (full_name: string, email: string | null, phone: string | null) => ({ full_name, email, phone })
const crm = (...results: unknown[]) => async () => ({ total: results.length, results })
const opening = 'Buyer agency for John and Mary Smith, 6 months'

test('only exact names count, because the CRM search is loose', () => {
  const raw = { results: [person('John Smith', 'john@example.com', '+18435550101'), person('Johnny Smith', 'x@example.com', null), person('John Smith Jr', 'y@example.com', null), person('John Smith', null, null), null] }
  assert.deepEqual(matches(raw, 'john smith'), [{ name: 'john smith', email: 'john@example.com', phone: '(843) 555-0101' }])
  assert.deepEqual(matches('junk', 'John Smith'), [])
})

test('known clients are filled in and labeled in the summary', async () => {
  const s = start(), find = crm(person('John Smith', 'john@example.com', '+18435550101'), person('Mary Smith', 'mary@example.com', '+18435550102'))
  assert.match((await talk(s, opening, tenant, { find })).message, /^What are they buying\?/)
  let last = ''
  for (const t of ['1', 'skip', 'skip', 'today', '3', 'yes', 'none', '90', 'skip']) last = (await talk(s, t, tenant, { find })).message
  assert.match(last, /john@example.com, \(843\) 555-0101 \(from SureSend\)/)
  assert.match((await talk(s, '3', tenant, { find })).message, /Email and cell for Mary Smith/, 'a wrong match can be replaced')
  assert.match((await talk(s, 'mary2@example.com 843-555-0109', tenant, { find })).message, /Contact 2: mary2@example.com, \(843\) 555-0109\n/)
})

test('two contacts with the same name: the agent picks, never the app', async () => {
  const s = start(), find = crm(person('John Smith', 'a@example.com', '+18435550101'), person('John Smith', 'b@example.com', '+18435550105'))
  const r = await talk(s, opening, tenant, { find })
  assert.match(r.message, /2 contacts named John Smith. Which one\?\n1 a@example.com, \(843\) 555-0101\n2 b@example.com/)
  assert.equal(s.facts.signers.buyer1!.email, undefined)
  assert.match((await talk(s, '7', tenant, { find })).message, /1 to 2/)
  assert.equal((await talk(s, '2', tenant, { find })).message, 'Email and cell for Mary Smith?')
  assert.equal(s.facts.signers.buyer1!.email, 'b@example.com')
})

test('a couple sharing one email is still asked for the second email', async () => {
  const s = start(), find = crm(person('John Smith', 'us@example.com', '+18435550101'), person('Mary Smith', 'us@example.com', '+18435550102'))
  assert.equal((await talk(s, opening, tenant, { find })).message, 'Email for Mary Smith?')
})

test('no match or a CRM outage just asks', async () => {
  for (const find of [crm(), async () => { throw new Error('down') }]) assert.equal((await talk(start(), opening, tenant, { find })).message, 'Email and cell for John Smith?')
})

test('works with a whole-deal message', async () => {
  const s = start(), said = 'Buyer agency for John and Mary Smith at three percent please'
  const ask = async () => ({ packet: 'buyer-agency', leftover: [], answers: [{ id: 'names', answer: 'John Smith and Mary Smith', quote: 'John and Mary Smith' }] })
  const r = await talk(s, said, tenant, { ask, find: crm(person('John Smith', 'john@example.com', '+18435550101')) })
  assert.match(r.message, /^Still need:\n- Email and cell for Mary Smith\n/)
})
