import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getPacketDefinition, packetIds, steelGroup } from '../src/definitions.ts'
import { addMonths, buildPlan, hasStop, parseDate, showDate } from '../src/plan.ts'
import { checkDraft, createDraftRequest, fillRequests, unusedRecipients, type Draft } from '../src/docusign.ts'
import type { Facts } from '../src/types.ts'
import { listingFacts } from './facts.ts'

const tenant = steelGroup()
const fixture = (name: string): Draft => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8'))
const rules = (f: Facts) => buildPlan(f, tenant).findings.filter(x => x.severity === 'stop').map(x => x.rule)
const change = (edit: (f: Facts) => void) => { const f = listingFacts(); edit(f); return f }

/** Applies the engine's own requests the way DocuSign does. */
function apply(f: Facts, draft: Draft): Draft {
  const plan = buildPlan(f, tenant)
  const remove = unusedRecipients(plan, tenant, draft)
  for (const { recipientId, tabs } of fillRequests(plan, tenant, draft)) for (const { tabId, value } of tabs.textTabs)
    draft.recipients.find(r => r.recipientId === recipientId)!.tabs!.textTabs!.find(t => t.tabId === tabId)!.value = value
  draft.recipients = draft.recipients.filter(r => !remove.includes(r.recipientId))
  return draft
}

test('every definition is internally consistent', () => {
  for (const id of packetIds) {
    const p = getPacketDefinition(id), docs = new Set(p.documents.map(d => d.key))
    for (const f of p.fields) for (const d of f.documents) assert.ok(docs.has(d), `${id}.${f.key} -> ${d}`)
    assert.equal(new Set(p.fields.map(f => f.key)).size, p.fields.length)
    const m = tenant.docusign.packets[id]!
    if (m.status !== 'ready') continue
    assert.deepEqual(Object.keys(m.documents!), p.documents.map(d => d.key))
    assert.deepEqual(Object.keys(m.fields!).sort(), p.fields.map(f => f.key).sort())
    assert.deepEqual(Object.keys(m.standing!).sort(), p.standing.map(s => s.key).sort())
  }
})

test('listing, one seller, pre-1978: real template draft becomes a clean draft', () => {
  const plan = buildPlan(listingFacts(), tenant)
  assert.deepEqual(plan.findings, [])
  assert.deepEqual(plan.packets.map(p => p.id), ['listing', 'listing-lead-paint'])
  const raw = fixture('listing-lead-paint-one-seller')
  assert.deepEqual(unusedRecipients(plan, tenant, raw), ['3'])
  assert.ok(hasStop(checkDraft(plan, tenant, raw)), 'the untouched template must not pass')
  assert.equal(hasStop(checkDraft(plan, tenant, apply(listingFacts(), raw))), false)
})

test('live proof: the filled draft read back from DocuSign on 2026-12-31 passes', () => {
  const draft = fixture('listing-lead-paint-one-seller-filled')
  assert.deepEqual(draft.recipients.map(r => r.roleName), ['Listing Agent', 'Seller 1'])
  assert.equal(hasStop(checkDraft(buildPlan(listingFacts(), tenant), tenant, draft)), false)
})

test('listing, two sellers, built 1978: no lead paint, both sellers', () => {
  const f = change(x => { x.property!.yearBuilt = 1978; x.signers.seller2 = { name: 'TEST Seller Two', email: 'test.seller2@example.com' } })
  const plan = buildPlan(f, tenant)
  assert.deepEqual(plan.packets.map(p => p.id), ['listing'])
  assert.equal(plan.values.ownerNames, 'TEST Seller One and TEST Seller Two')
  assert.deepEqual(checkDraft(plan, tenant, apply(f, fixture('listing-two-sellers'))), [])
})

test('values come from the facts, with the exact brokerage name', () => {
  const v = buildPlan(listingFacts(), tenant).values
  assert.equal(v.brokerageName, 'Keller Williams Pawleys Island')
  assert.equal(v.propertyFull, '100 Test Street, Unit 4B, Pawleys Island, SC 29585')
  assert.equal(v.listPrice, '450,000')
  assert.equal(v.endDate, '07/15/2027')
  assert.equal(v.mlsByTerm, 'To be listed in CCAR MLS by 01/15/2027 EOD.')
})

test('negotiated fees and term replace the 3% and 6-month template defaults', () => {
  const f = change(x => { Object.assign(x.intake, { brokerFeePct: 2.5, buyerBrokerPct: 2, unrepresentedBuyerPct: 1, termMonths: 12 }) })
  const draft = apply(f, fixture('listing-lead-paint-one-seller'))
  assert.equal(hasStop(checkDraft(buildPlan(f, tenant), tenant, draft)), false)
  const value = (label: string) => draft.recipients[0]!.tabs!.textTabs!.find(t => t.tabLabel === label)!.value
  assert.deepEqual(['Broker Fee Pct', 'Buyer Broker Pct', 'Unrepresented Buyer Extra Pct', 'End Date'].map(value), ['2.5', '2', '1', '01/15/2028'])
  assert.match(value('Other Terms 2')!, /12 months/)
})

test('the check catches a tampered draft', () => {
  const plan = buildPlan(listingFacts(), tenant)
  const broken = (edit: (d: Draft) => void) => { const d = apply(listingFacts(), fixture('listing-lead-paint-one-seller')); edit(d); return checkDraft(plan, tenant, d).filter(f => f.severity === 'stop').map(f => f.rule) }
  assert.ok(broken(d => { d.documents.pop() }).includes('documents'))
  assert.ok(broken(d => { d.recipients[1]!.tabs!.initialHereTabs = [] }).includes('standing-rule'))
  assert.ok(broken(d => { d.recipients[1]!.tabs!.signHereTabs = [] }).includes('signature'))
  assert.ok(broken(d => { d.recipients[1]!.email = 'x@example.com' }).includes('recipients'))
  assert.ok(broken(d => { d.recipients[0]!.tabs!.textTabs!.find(t => t.tabLabel === 'Listing Brokerage')!.value = 'The Steel Group' }).includes('fields'))
})

test('a stop for each business rule', () => {
  const cases: [string, (f: Facts) => void][] = [
    ['signer-email', f => { delete f.signers.seller1!.email }],
    ['signer-missing', f => { delete f.signers.seller1 }],
    ['one-recipient-per-person', f => { f.signers.seller2 = { name: 'TEST Seller Two', email: 'TEST.seller1@example.com' } }],
    ['one-recipient-per-person', f => { f.signers.seller2 = { name: 'test  seller one', email: 'other@example.com' } }],
    ['sc-only', f => { f.property!.state = 'NC' }],
    ['year-built', f => { delete f.property!.yearBuilt }],
    ['year-built', f => { f.property!.confirmed = ['address'] }],
    ['address-unverified', f => { f.property!.confirmed = ['yearBuilt'] }],
    ['new-construction', f => { f.intake.extraTerm1 = 'Sold as NC.' }],
    ['missing', f => { delete f.intake.brokerFeePct }],
    ['missing', f => { delete f.intake.mlsDate }],
    ['invalid', f => { f.intake.listPrice = 'a lot' }],
    ['invalid', f => { f.intake.startDate = '2027-02-30' }],
    ['dates', f => { f.intake.endDate = '2027-09-01' }],
  ]
  for (const [rule, edit] of cases) {
    const f = change(edit)
    assert.ok(rules(f).includes(rule), rule)
    assert.throws(() => createDraftRequest(buildPlan(f, tenant), tenant, 'x'), /Fix every stop/)
  }
})

const offer = (): Facts => ({
  packet: 'buyer-offer',
  signers: {
    buyer1: { name: 'TEST Buyer One', email: 'b1@example.com', phone: '(843) 555-0101' },
    buyersAgent: { name: 'TEST Buyers Agent', email: 'ba@example.com', phone: '(843) 555-0102' },
  },
  property: { ...listingFacts().property! },
  intake: { price: 250000, paymentType: 'cash', closingDate: '2027-01-15', appraisalContingent: 'no', saleContingent: 'no', offerExpires: '01/06/2027 5:00 PM', listingAgentName: 'TEST Other Agent', listingBrokerage: 'TEST Realty' },
})

test('offer: lead paint form, weekday closing, separate agents', () => {
  const keys = (f: Facts) => buildPlan(f, tenant).packets[0]!.documents.map(d => d.key)
  assert.deepEqual(rules(offer()), [])
  assert.ok(keys(offer()).includes('lead-paint-offer'))
  const newer = offer(); newer.property!.yearBuilt = 2001
  assert.ok(!keys(newer).includes('lead-paint-offer'))
  const sat = offer(); sat.intake.closingDate = '2027-01-16'
  assert.ok(rules(sat).includes('invalid'))
  const same = offer(); same.intake.listingAgentName = 'Test Buyers Agent'
  assert.ok(rules(same).includes('separate-agents'))
})

test('packets that are not ready refuse to draft instead of producing a bad one', () => {
  assert.throws(() => createDraftRequest(buildPlan(offer(), tenant), tenant, 'x'), /Form Library/)
  const f: Facts = { packet: 'buyer-agency', signers: offer().signers, intake: { startDate: '2027-01-04', termMonths: 6, buyerBrokerFeePct: 3 } }
  assert.deepEqual(rules(f), [])
  assert.throws(() => createDraftRequest(buildPlan(f, tenant), tenant, 'x'), /rebuilt/)
  assert.equal(fixture('buyer-agency').recipients.flatMap(r => Object.values(r.tabs ?? {}).flat()).length, 0)
})

test('requests are always drafts', () => {
  assert.equal(createDraftRequest(buildPlan(listingFacts(), tenant), tenant, 'x').status, 'created')
})

test('month arithmetic clamps to the end of short months', () => {
  assert.equal(showDate(addMonths(parseDate('2026-08-31')!, 6)), '02/28/2027')
  assert.equal(showDate(addMonths(parseDate('2026-12-03')!, 6)), '06/03/2027')
})
