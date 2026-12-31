import { test } from 'node:test'
import assert from 'node:assert/strict'
import { steelGroup } from '../src/definitions.ts'
import { hasStop } from '../src/plan.ts'
import { newSession, stepIds, type Reading } from '../src/chat.ts'
import { converse, GUIDE, readerPrompt } from '../src/reader.ts'

const tenant = steelGroup()
const start = () => newSession({ name: 'TEST Agent', email: 'agent@example.com', phone: '(843) 555-0100' }, '2026-12-31')
/** Stands in for the model with a fixed reading. */
const model = (packet: string | null, answers: [string, string, string][], leftover: string[] = []) => async () =>
  ({ packet, answers: answers.map(([id, answer, quote]) => ({ id, answer, quote })), leftover }) satisfies Reading
const never = async () => { throw new Error('should not be called') }

const deal = "Buyer agency for John and Mary Smith, john@example.com 843-555-0101, mary@example.com 843-555-0102. House in Murrells Inlet, 400 to 550k. Signing Monday for 6 months at 3%, seller can pay, 90 day protection, no extra fees"
const dealReading = model('buyer-agency', [
  ['names', 'John Smith and Mary Smith', 'John and Mary Smith'], ['contact1', 'john@example.com 843-555-0101', 'john@example.com 843-555-0101'],
  ['contact2', 'mary@example.com 843-555-0102', 'mary@example.com 843-555-0102'], ['propertyType', 'Residential', 'House'],
  ['priceRange', '400 to 550k', '400 to 550k'], ['generalLocation', 'Murrells Inlet', 'Murrells Inlet'], ['startDate', '2027-01-04', 'Signing Monday'],
  ['term', '6 months', '6 months'], ['buyerBrokerFeePct', '3%', '3%'], ['sellerMayPay', 'YES', 'seller can pay'],
  ['bonus', 'NO', 'no extra fees'], ['retainer', 'NO', 'no extra fees'], ['adminFee', 'NO', 'no extra fees'], ['protectionDays', '90', '90 day protection'],
])

test('a whole buyer deal in one message goes straight to the summary, then approves only on YES', async () => {
  const s = start(), r = await converse(s, deal, tenant, dealReading)
  assert.match(r.message, /^Buyer Agency\n1\. Buyers: John Smith and Mary Smith/)
  assert.match(r.message, /ends 07\/04\/2027/)
  assert.equal(r.approved, undefined)
  const { approved } = await converse(s, 'yes', tenant, never)
  assert.equal(hasStop(approved!.findings), false)
})

test('a partial deal lists everything still missing', async () => {
  const s = start()
  const r = await converse(s, 'Buyer agency for John and Mary Smith at 3% with a 295 admin fee', tenant, model('buyer-agency', [
    ['names', 'John Smith and Mary Smith', 'John and Mary Smith'], ['buyerBrokerFeePct', '3%', '3%'], ['adminFee', 'YES', '295 admin fee'], ['adminFeeAmount', '$295', '295 admin fee']]))
  for (const x of ['Email and cell for John Smith', 'Email and cell for Mary Smith', 'Term', 'Protection period', 'Extra fees', 'Admin fee due']) assert.ok(r.message.includes(`- ${x}`), x)
  assert.doesNotMatch(r.message, /- Broker fee/)
  assert.match(r.message, /First: Email and cell for John Smith\?$/)
  assert.equal(s.facts.intake.bonus, undefined, 'fees nobody mentioned are asked, never assumed')
})

test('an answer without the agent\'s own words behind it is thrown out', async () => {
  const s = start()
  await converse(s, 'Buyer agency for Pat Jones, buying a house for about 6 months', tenant, model('buyer-agency', [
    ['names', 'Pat Jones', 'Pat Jones'], ['buyerBrokerFeePct', '3%', 'usual 3%'], ['protectionDays', '90', '']]))
  assert.equal(s.facts.signers.buyer1!.name, 'Pat Jones')
  assert.equal(s.facts.intake.buyerBrokerFeePct, undefined)
  assert.equal(s.facts.intake.protectionDays, undefined)
})

test('the same rules apply: out-of-state property and bad values are refused with the reason', async () => {
  const s = start()
  const r = await converse(s, 'Listing for Pat Jones at 1 Main St, Charlotte NC 28202 at 40% fee', tenant, model('listing', [
    ['names', 'Pat Jones', 'Pat Jones'], ['address', '1 Main St, Charlotte, NC 28202', '1 Main St, Charlotte NC 28202'], ['brokerFeePct', '40%', '40% fee']]))
  assert.match(r.message, /South Carolina/)
  assert.match(r.message, /Listing fee must be a percentage/)
  assert.equal(s.facts.property, undefined)
})

test('terms with no place on the forms are called out and stay in the summary', async () => {
  const s = start()
  const r = await converse(s, `${deal}, and no dual agency please`, tenant, async () => ({ ...await dealReading(), leftover: ['no dual agency'] }))
  assert.match(r.message, /Not in this draft: no dual agency/)
})

test('the summary can be changed in plain words, and "yes but" never approves', async () => {
  const s = start()
  await converse(s, deal, tenant, dealReading)
  const r = await converse(s, 'yes but make the fee 2.5% and add a retainer', tenant, model(null, [['buyerBrokerFeePct', '2.5%', 'fee 2.5%'], ['retainer', 'YES', 'add a retainer']]))
  assert.equal(r.approved, undefined)
  assert.match(r.message, /- Retainer\n- Retainer credited/)
  assert.equal(s.facts.intake.buyerBrokerFeePct, 2.5)
  assert.equal(s.facts.signers.buyer2!.email, 'mary@example.com')
})

test('a listing with the county said separately', async () => {
  const s = start()
  const r = await converse(s, 'New listing, Pat Jones, 100 Test St, Conway SC 29526, Horry County, built 1965', tenant, model('listing', [
    ['names', 'Pat Jones', 'Pat Jones'], ['address', '100 Test St, Conway, SC 29526', '100 Test St, Conway SC 29526'], ['county', 'Horry', 'Horry County'], ['yearBuilt', '1965', 'built 1965']]))
  assert.equal(s.facts.property!.county, 'Horry')
  assert.equal(s.facts.property!.yearBuilt, 1965)
  assert.match(r.message, /- List price/)
})

test('short answers skip the model, and the chat still works when the model fails or returns junk', async () => {
  for (const ask of [async () => { throw new Error('down') }, async () => 'junk', async () => ({ answers: [{ id: 3 }] })]) {
    const s = start()
    assert.equal((await converse(s, 'Buyer agency for John and Mary Smith, 6 months', tenant, ask)).message, 'Email and cell for John Smith?')
    assert.equal((await converse(s, 'john@example.com 843-555-0101', tenant, never)).message, 'Email and cell for Mary Smith?')
  }
})

test('the prompt covers every question in the chat', () => {
  for (const p of Object.keys(GUIDE)) for (const id of stepIds(p)) if (id !== 'fees') assert.ok(GUIDE[p]![id], `${p} ${id}`)
  assert.match(readerPrompt(start(), 'x'), /Today is Thursday, 2026-12-31/)
})
