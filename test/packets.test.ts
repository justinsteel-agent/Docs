import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getPacketDefinition, packetIds, steelGroup } from '../src/definitions.ts'
import { addMonths, buildPlan, hasStop, parseDate, showDate } from '../src/plan.ts'
import { addedInitials, checkDraft, createDraftRequest, fillRequests, unusedRecipients, type Draft } from '../src/docusign.ts'
import type { Facts } from '../src/types.ts'
import { buyerFacts, listingFacts, offerFacts } from './facts.ts'

const tenant = steelGroup()
const fixture = (name: string): Draft => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8'))
const rules = (f: Facts) => buildPlan(f, tenant).findings.filter(x => x.severity === 'stop').map(x => x.rule)
const change = (edit: (f: Facts) => void) => { const f = listingFacts(); edit(f); return f }

/** Applies the engine's own requests the way DocuSign does. */
function apply(f: Facts, draft: Draft): Draft {
  const plan = buildPlan(f, tenant)
  const remove = unusedRecipients(plan, tenant, draft)
  for (const { recipientId, tabs } of fillRequests(plan, tenant, draft)) {
    const has = draft.recipients.find(r => r.recipientId === recipientId)!.tabs!
    for (const { tabId, value } of tabs.textTabs ?? []) has.textTabs!.find(t => t.tabId === tabId)!.value = value
    for (const { tabId, optional, scaleValue } of tabs.initialHereTabs ?? []) Object.assign(has.initialHereTabs!.find(t => t.tabId === tabId)!, { optional, scaleValue: scaleValue ?? '1' })
  }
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
    assert.deepEqual(Object.keys(m.fields!).sort(), p.fields.filter(f => f.documents.length).map(f => f.key).sort())
    assert.deepEqual(Object.keys(m.conditionalInitials ?? {}), (p.conditionalInitials ?? []).map(c => c.key))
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
  assert.deepEqual(checkDraft(plan, tenant, apply(f, fixture('listing-two-sellers'))).map(x => x.rule), ['printed-agent'])
  f.signers.listingAgent!.name = 'Justin Steel'
  assert.ok(!checkDraft(buildPlan(f, tenant), tenant, fixture('listing-two-sellers')).some(x => x.rule === 'printed-agent'))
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
  assert.deepEqual(['Broker Fee Pct', 'Buyer Broker Pct', 'Unrepresented Buyer Fee Pct', 'End Date'].map(value), ['2.5', '2', '1', '01/15/2028'])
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

const offer = (edit: (f: Facts) => void = () => {}) => { const f = offerFacts(); edit(f); return f }
const today = '2026-12-31'
const offerRules = (f: Facts) => buildPlan(f, tenant, today).findings.filter(x => x.severity === 'stop').map(x => x.rule)

test('offer, two buyers, pre-1978: real template draft becomes a clean draft', () => {
  const plan = buildPlan(offer(), tenant, today)
  assert.deepEqual(plan.findings, [])
  const raw = fixture('buyer-offer-lead-paint')
  assert.ok(hasStop(checkDraft(plan, tenant, raw)), 'the untouched template must not pass')
  const placed = addedInitials(plan, tenant, raw)
  assert.deepEqual(placed.map(p => [p.recipientId, p.tabs.initialHereTabs[0]!.xPosition, p.tabs.initialHereTabs[0]!.yPosition]), [['2', '142', '244'], ['3', '160', '244']])
  for (const { recipientId, tabs } of placed) raw.recipients.find(r => r.recipientId === recipientId)!.tabs!.initialHereTabs!.push({ tabId: `new${recipientId}`, ...tabs.initialHereTabs[0]! })
  for (const { recipientId, tabs } of fillRequests(plan, tenant, raw)) {
    const on = raw.recipients.find(r => r.recipientId === recipientId)!.tabs!
    for (const { tabId, value } of tabs.textTabs ?? []) on.textTabs!.find(t => t.tabId === tabId)!.value = value
    for (const { tabId, selected } of tabs.checkboxTabs ?? []) on.checkboxTabs!.find(t => t.tabId === tabId)!.selected = selected
  }
  assert.equal(hasStop(checkDraft(plan, tenant, raw)), false)
  const must = raw.recipients.slice(1).map(r => r.tabs!.initialHereTabs!.filter(t => /^310 option/.test(t.tabLabel) && t.optional === 'false').map(t => t.tabLabel))
  assert.deepEqual(must, [['310 option A'], ['310 option A']])
  const buyer = raw.recipients[1]!.tabs!.initialHereTabs!
  buyer.push({ ...buyer.find(t => t.tabLabel === '310 option A')!, tabId: 'x', tabLabel: '310 option B', optional: 'true' })
  assert.ok(checkDraft(plan, tenant, raw).some(x => x.severity === 'stop' && /310 option B/.test(x.message)), 'a box for the option not chosen must stop the draft')
})

test('offer: Option A or B follows what the seller pays', () => {
  const b = offer(f => { f.intake.brokerCreditOption = 'B'; delete f.intake.brokerCredit })
  assert.deepEqual(offerRules(b), [])
  assert.deepEqual(buildPlan(b, tenant, today).initials, ['optionB'])
  const none = offer(f => { for (const k of ['sellerPaidCosts', 'brokerCreditOption', 'brokerCredit']) delete f.intake[k] })
  assert.deepEqual(offerRules(none), [])
  assert.deepEqual(buildPlan(none, tenant, today).initials, [])
  assert.ok(offerRules(offer(f => { delete f.intake.brokerCreditOption; delete f.intake.brokerCredit })).includes('broker-credit'), 'an open choice must stop the draft')
  assert.ok(offerRules(offer(f => { f.intake.brokerCredit = '7,000' })).includes('broker-credit'), 'more than the seller pays must stop the draft')
})

test('live proof: the filled offer read back from DocuSign on 2026-12-31 passes', () => {
  const draft = fixture('buyer-offer-lead-paint-filled')
  assert.deepEqual(draft.recipients.map(r => r.roleName), ["Buyer's Agent", 'Buyer 1', 'Buyer 2'])
  const found = checkDraft(buildPlan(offer(), tenant, today), tenant, draft)
  assert.equal(hasStop(found), false)
  assert.ok(found.some(f => /Lead paint/.test(f.message)))
})

test('offer: lead paint form, weekday closing, separate agents', () => {
  const packets = (f: Facts) => buildPlan(f, tenant, today).packets.map(p => p.id)
  assert.deepEqual(packets(offer()), ['buyer-offer', 'offer-lead-paint'])
  assert.deepEqual(packets(offer(f => { f.property!.yearBuilt = 1978 })), ['buyer-offer'])
  assert.ok(offerRules(offer(f => { f.intake.closingDate = '2027-02-13' })).includes('invalid'))
  assert.ok(offerRules(offer(f => { f.intake.listingAgentName = 'Test Buyers Agent' })).includes('separate-agents'))
})

test('offer: dates after closing are stopped', () => {
  for (const key of ['offerExpiresDate', 'dueDiligenceDeadline', 'earnestDate', 'loanApprovalBy']) assert.ok(offerRules(offer(f => { f.intake[key] = '2027-02-15' })).includes('dates'), key)
})

test('a cash offer leaves every loan field and box empty', () => {
  const cash = offer(f => {
    f.intake.paymentType = 'cash'
    for (const k of ['loanContingent', 'loanType', 'loanTerm', 'loanMaxPct', 'loanApplyBy', 'loanApprovalBy', 'lender']) delete f.intake[k]
    f.intake.loanContingent = 'no' // the chat sets this for cash
  })
  assert.deepEqual(offerRules(cash), [])
  const raw = fixture('buyer-offer-lead-paint'), sent = new Map(fillRequests(buildPlan(cash, tenant, today), tenant, raw).flatMap(r => (r.tabs.textTabs ?? []).map(t => [t.tabId, t.value])))
  const filled = raw.recipients[0]!.tabs!.textTabs!.filter(t => sent.get(t.tabId)).map(t => t.tabLabel)
  assert.ok(filled.includes('Pay Cash X'))
  assert.deepEqual(filled.filter(l => /^(Loan|Lender|Pay Financed)/.test(l) && l !== 'Loan Not Contingent X'), [])
})

test('packets that are not ready refuse to draft instead of producing a bad one', () => {
  const t = steelGroup()
  t.docusign.packets['buyer-offer'] = { status: 'blocked', blockedReason: 'The offer template is not built yet.' } as never
  assert.throws(() => createDraftRequest(buildPlan(offer(), t, today), t, 'x'), /not built yet|Fix every stop/)
})

const buyer = (edit: (f: Facts) => void = () => {}) => { const f = buyerFacts(); edit(f); return f }
const label = (d: Draft, name: string) => d.recipients[0]!.tabs!.textTabs!.find(t => t.tabLabel === name)!.value ?? ''

test('buyer agency, two buyers, every fee: real template draft becomes a clean draft', () => {
  const plan = buildPlan(buyerFacts(), tenant)
  assert.deepEqual(plan.findings.map(f => f.rule), ['blank']) // bonus given in dollars, so the % stays blank
  assert.ok(hasStop(checkDraft(plan, tenant, fixture('buyer-agency'))), 'the untouched template must not pass')
  const d = apply(buyerFacts(), fixture('buyer-agency'))
  assert.equal(hasStop(checkDraft(plan, tenant, d)), false)
  assert.equal(label(d, 'End Date'), '07/04/2027')
  assert.deepEqual(['Type Residential X', 'Type Other X', 'Retainer Credited X', 'Retainer Not Credited X', 'Admin Fee By Days X', 'Admin Fee Not Credited X', 'Seller May Pay X', 'Seller May Not Pay X'].map(n => label(d, n)), ['X', '', 'X', '', 'X', 'X', 'X', ''])
  const agency = d.recipients[1]!.tabs!.initialHereTabs!.filter(t => /^Dual|^Designated/.test(t.tabLabel)).map(t => t.tabLabel)
  assert.deepEqual(agency, ['Dual Agency may be considered', 'Designated Agency may be considered'])
})

test('buyer agency, one buyer, no extra fees', () => {
  const f = buyer(x => {
    delete x.signers.buyer2
    for (const k of ['bonusAmount', 'retainerAmount', 'retainerCredited', 'adminFeeAmount', 'adminFeeDue', 'adminFeeDays', 'adminFeeTreatment']) delete x.intake[k]
    Object.assign(x.intake, { bonus: 'no', retainer: 'no', adminFee: 'no', sellerMayPay: 'no' })
  })
  const raw = fixture('buyer-agency')
  Object.assign(raw.recipients[2]!, { name: '', email: '' }) // how DocuSign returns a role nobody was assigned to
  const d = apply(f, raw)
  assert.equal(hasStop(checkDraft(buildPlan(f, tenant), tenant, d)), false)
  assert.deepEqual(d.recipients.map(r => r.roleName), ["Buyer's Agent", 'Buyer 1'])
  assert.equal(label(d, 'Buyer Names'), 'TEST Buyer One')
  assert.equal(label(d, 'Buyer 2 Email'), '')
  assert.equal(d.recipients[1]!.tabs!.initialHereTabs!.find(t => t.tabLabel === 'Retainer option')!.optional, 'true')
})

test('buyer agency terms are asked every time and never assumed', () => {
  for (const k of ['propertyType', 'buyerBrokerFeePct', 'sellerMayPay', 'bonus', 'retainer', 'adminFee', 'protectionDays', 'retainerAmount', 'retainerCredited', 'adminFeeAmount', 'adminFeeDue', 'adminFeeDays', 'adminFeeTreatment', 'bonusAmount'])
    assert.ok(rules(buyer(f => { delete f.intake[k] })).includes('missing'), k)
  assert.ok(rules(buyer(f => { f.intake.bonusPct = 1 })).includes('missing'))
  assert.ok(rules(buyer(f => { f.intake.retainer = 'no' })).includes('contradiction'))
  assert.ok(rules(buyer(f => { f.intake.adminFeeTreatment = 'sole' })).includes('contradiction'))
})

test('live proof: the filled buyer agency draft read back from DocuSign on 2026-12-31 passes', () => {
  assert.equal(hasStop(checkDraft(buildPlan(buyerFacts(), tenant), tenant, fixture('buyer-agency-filled'))), false)
})

test('buyer agency: a name too long for its line is flagged', () => {
  const f = buyer(x => { x.signers.buyer1!.name = 'TEST Bartholomew Featherstonehaugh' })
  assert.ok(buildPlan(f, tenant).findings.some(x => x.rule === 'too-long' && x.severity === 'warn'))
})

test('buyer agency: a fee without required initials is caught', () => {
  const d = apply(buyerFacts(), fixture('buyer-agency'))
  d.recipients[1]!.tabs!.initialHereTabs!.find(t => t.tabLabel === 'Admin fee option')!.optional = 'true'
  assert.ok(checkDraft(buildPlan(buyerFacts(), tenant), tenant, d).some(f => f.rule === 'initials'))
  const big = apply(buyerFacts(), fixture('buyer-agency'))
  big.recipients[1]!.tabs!.initialHereTabs!.find(t => t.tabLabel === 'Bonus option')!.scaleValue = '1'
  assert.ok(checkDraft(buildPlan(buyerFacts(), tenant), tenant, big).some(f => f.rule === 'initials'))
})

test('requests are always drafts', () => {
  assert.equal(createDraftRequest(buildPlan(listingFacts(), tenant), tenant, 'x').status, 'created')
})

test('month arithmetic clamps to the end of short months', () => {
  assert.equal(showDate(addMonths(parseDate('2026-08-31')!, 6)), '02/28/2027')
  assert.equal(showDate(addMonths(parseDate('2026-12-03')!, 6)), '06/03/2027')
})

test('offers need the form editions confirmed in the last 30 days', () => {
  const f = change(x => { x.packet = 'buyer-offer' })
  const stops = (confirmed?: string) => {
    const t = steelGroup(), m = t.docusign.packets['buyer-offer']!
    if (confirmed) m.editionsConfirmed = confirmed
    else delete m.editionsConfirmed
    return buildPlan(f, t, '2026-12-31').findings.filter(x => x.rule === 'editions').map(x => x.severity)
  }
  assert.deepEqual(stops('2026-12-31'), [])
  assert.deepEqual(stops('2026-12-01'), [])
  for (const bad of [undefined, '2026-11-30', '2027-01-01', 'soon']) assert.deepEqual(stops(bad), ['stop'], String(bad))
  assert.deepEqual(buildPlan(listingFacts(), tenant, '2030-01-01').findings, [])
})

test('offer: deadlines can count from the Effective Date, in smaller type so they fit', () => {
  const f = (days: string) => offer(x => { x.intake.earnestDate = '5 days after Effective Date'; x.intake.dueDiligenceDeadline = days })
  const plan = buildPlan(f('10 days after Effective Date'), tenant, today)
  assert.deepEqual(plan.findings, [])
  assert.equal(plan.values.dueDiligenceDeadline, '10 days after Effective Date')
  const sent = fillRequests(plan, tenant, fixture('buyer-offer-lead-paint')).flatMap(r => r.tabs.textTabs ?? [])
  assert.deepEqual(sent.filter(t => / after Effective Date$/.test(t.value)).map(t => t.fontSize).sort(), ['size7', 'size8'])
  assert.ok(offerRules(f('90 days after Effective Date')).includes('dates'), 'a deadline past closing must stop the draft')
  assert.ok(offerRules(f('soon')).includes('invalid'))
})

test('offer: a CL-100 box that is not ticked right stops the draft', () => {
  const plan = buildPlan(offer(), tenant, today), draft = fixture('buyer-offer-lead-paint-filled')
  assert.equal(hasStop(checkDraft(plan, tenant, draft)), false)
  draft.recipients[0]!.tabs!.checkboxTabs!.find(t => t.tabLabel === 'CL100 Buyer pays')!.selected = 'true'
  assert.ok(checkDraft(plan, tenant, draft).some(x => x.severity === 'stop' && /buyer pays/.test(x.message)))
  const none = buildPlan(offer(x => { x.intake.cl100 = 'no'; delete x.intake.cl100By; delete x.intake.cl100Days }), tenant, today)
  assert.equal(none.values.cl100NotContingent, 'X')
  assert.ok(!Object.keys(none.values).some(k => /^cl100(Buyer|Seller|Days|Contingent)/.test(k) && none.values[k]))
})
