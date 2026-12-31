import { test } from 'node:test'
import assert from 'node:assert/strict'
import { steelGroup } from '../src/definitions.ts'
import { hasStop } from '../src/plan.ts'
import { createDraftRequest } from '../src/docusign.ts'
import { newSession, OPENING, readDate, readNames, reply, type Reply, type Session } from '../src/chat.ts'

const tenant = steelGroup()
const agent = { name: 'TEST Agent', email: 'agent@example.com', phone: '(843) 555-0100' }
const start = () => newSession({ ...agent }, '2026-12-31')
/** Sends every message and returns the last reply. */
const say = (s: Session, ...texts: string[]): Reply => {
  let last: Reply = { message: '' }
  for (const t of texts) {
    last = reply(s, t, tenant)
    assert.match(last.message, /^[\x20-\x7E\n]+$/, 'plain characters keep texts cheap and readable')
  }
  return last
}
const buyers = ['Buyer agency for John and Mary Smith, 6 months', 'john@example.com 843-555-0101', 'mary@example.com 8435550102', '1', '400k to 550k', 'skip', '1/4', '3%', 'yes', 'none', '90', 'skip']
const seller = ['listing', 'Test Seller', 'seller@example.com 843-555-0101', '100 Test St, Unit 4B, Pawleys Island SC 29585', 'Georgetown', 'same', '1965', '450k', 'today', 'Jan 15', '6', '3', '2.5', '0', 'none']

test('greeting gets the exact opening line', () => assert.equal(say(start(), 'hi').message, 'What can I help you draft today?'))

test('buyer agency: one sentence in, only missing facts asked, approved plan out', () => {
  const s = start()
  assert.equal(say(s, buyers[0]!).message, 'Email and cell for John Smith?')
  const summary = say(s, ...buyers.slice(1)).message
  assert.match(summary, /Buyers: John Smith and Mary Smith/)
  assert.match(summary, /6 months, ends 07\/04\/2027/)
  assert.match(summary, /Extra fees: none/)
  const { approved } = say(s, 'YES')
  assert.equal(hasStop(approved!.findings), false)
  assert.equal(approved!.values.buyerNames, 'John Smith and Mary Smith')
  assert.equal(approved!.values.buyer2Phone, '(843) 555-0102')
  assert.equal(approved!.values.bonusAmount, undefined)
  assert.equal(createDraftRequest(approved!, tenant, 'x').status, 'created')
})

test('listing: older home adds the lead paint form', () => {
  const s = start(), summary = say(s, ...seller).message
  assert.match(summary, /1965 \(lead paint form added\)/)
  assert.match(summary, /\$450,000/)
  const { approved } = say(s, 'yes')
  assert.deepEqual(approved!.packets.map(p => p.id), ['listing', 'listing-lead-paint'])
  assert.equal(approved!.values.endDate, '07/15/2027')
  assert.equal(approved!.values.unrepresentedBuyerPct, '0')
})

test('the owner contact lines and the lead paint address are filled from the deal', () => {
  const s = start(); say(s, ...seller)
  const v = say(s, 'yes').approved!.values, home = '100 Test St, Unit 4B, Pawleys Island, SC 29585'
  assert.deepEqual([v.owner1Email, v.owner1Phone, v.owner2Email, v.ownerAddress, v.propertyFull], ['seller@example.com', '(843) 555-0101', undefined, home, home])
})

test('an owner who gets mail elsewhere, or who gave no address', () => {
  const at = (t: string) => { const s = start(), r = say(s, ...seller.map(x => (x === 'same' ? t : x))); return [r.message, s.facts.intake.ownerAddress, say(s, 'yes').approved] as const }
  const away = at('9 Oak Ave, Raleigh, NC 27601')
  assert.equal(away[1], '9 Oak Ave, Raleigh, North Carolina 27601')
  assert.ok(away[2], 'a North Carolina address must not trip the New Construction rule')
  assert.match(at('skip')[0], /mailing address: left blank/)
  const s = start(); say(s, ...seller.slice(0, 5))
  assert.match(say(s, 'not the same').message, /reply SAME or SKIP/)
})

test('the summary shows the unrepresented buyer total', () => {
  const s = start(), r = say(s, ...seller.map((x, i) => (i === 13 ? '3' : x)))
  assert.match(r.message, /Unrepresented buyer fee: 3% \(6% total with the listing fee\)/)
})

test('every extra fee gets its follow-up questions', () => {
  const s = start()
  say(s, ...buyers.slice(0, 9))
  const m = say(s, 'bonus, retainer and admin', '1%', '500', 'yes', '295', '2', '10', '2', '90', 'skip').message
  for (const x of [/Bonus: 1%/, /Retainer: \$500/, /Admin fee: \$295/, /10 days/, /On top of it/]) assert.match(m, x)
  assert.deepEqual(say(s, 'yes').approved!.initials, ['bonus', 'retainer', 'adminFee'])
})

test('a line can be changed from the summary, and dropped fees leave nothing behind', () => {
  const s = start()
  say(s, ...buyers.slice(0, 9), 'retainer', '500', 'no', '90', 'skip')
  const line = (label: string) => /(\d+)\. /.exec(say(s, 'huh').message && reviewLine(s, label))![1]!
  assert.equal(say(s, line('Extra fees')).message.startsWith('Any extra fees?'), true)
  assert.doesNotMatch(say(s, 'none').message, /Retainer/)
  assert.equal(s.facts.intake.retainerAmount, undefined)
  assert.equal(say(s, line('Broker fee')).message, 'What is your fee, as a percentage?')
  assert.match(say(s, '2.5').message, /Broker fee: 2.5%/)
  say(s, line('Buyers'))
  assert.equal(say(s, 'Pat Jones').message, 'Email and cell for Pat Jones?')
})
/** Reads the current summary without changing the deal. */
function reviewLine(s: Session, label: string) {
  const copy = structuredClone(s)
  copy.stage = 'asking'
  copy.facts.intake.protectionDays = undefined
  return reply(copy, '90', tenant).message.split('\n').find(l => l.includes(`. ${label}:`))!
}

test('nothing is approved without a clear YES to the summary', () => {
  for (const t of ['ok', 'maybe', 'yes but change the fee', 'sure', '99']) {
    const s = start()
    say(s, ...buyers)
    assert.equal(say(s, t).approved, undefined, t)
    assert.equal(s.stage, 'review')
  }
  const s = start()
  say(s, ...buyers.slice(0, 4))
  assert.equal(say(s, 'yes').approved, undefined)
  const once = start()
  say(once, ...buyers, 'yes')
  assert.equal(say(once, 'yes').approved, undefined, 'a repeated YES never approves twice')
})

test('business rules stop the conversation where the problem is', () => {
  const s = start()
  say(s, buyers[0]!, buyers[1]!)
  assert.match(say(s, 'john@example.com 843-555-0102').message, /needs their own|need their own/)
  assert.match(say(s, 'she has no email').message, /sign on paper/)
  const l = start()
  say(l, ...seller.slice(0, 3))
  assert.match(say(l, '1 Main St, Charlotte NC 28202').message, /South Carolina/)
  say(l, ...seller.slice(3, 6))
  assert.match(say(l, 'not sure').message, /lead paint/)
  const t = start()
  say(t, ...seller.slice(0, -1))
  assert.match(say(t, 'Sold as NC').message, /New Construction/)
})

test('start over clears the deal', () => {
  const s = start()
  say(s, ...buyers)
  assert.equal(say(s, 'start over').message, OPENING)
  assert.deepEqual(s.facts, { packet: '', signers: {}, intake: {} })
})

test('names and dates are read the way people type them', () => {
  assert.deepEqual(readNames('john & mary smith'), ['John Smith', 'Mary Smith'])
  assert.deepEqual(readNames('John Smith and Mary Jones'), ['John Smith', 'Mary Jones'])
  assert.deepEqual(readNames("Pat O'Neal"), ["Pat O'Neal"])
  const d = (t: string) => readDate(t, '2026-12-31')
  assert.deepEqual(['today', 'tomorrow', '1/4', '1/4/27', 'Jan 4th, 2027', '12/31', '2/30', 'soon'].map(d), ['2026-12-31', '2027-01-01', '2027-01-04', '2027-01-04', '2027-01-04', '2026-12-31', undefined, undefined])
})

test('opening messages in different wording', () => {
  const first = (t: string) => { const s = start(); say(s, t); return [s.facts.packet, s.facts.signers.buyer1?.name ?? s.facts.signers.seller1?.name, s.facts.intake.termMonths] }
  assert.deepEqual(first('buyer agency for Pat Jones for six months'), ['buyer-agency', 'Pat Jones', 6])
  assert.deepEqual(first("Buyer's agreement, 3 months, for Pat Jones"), ['buyer-agency', 'Pat Jones', 3])
  assert.deepEqual(first('New listing for Pat Jones at 100 Main St'), ['listing', 'Pat Jones', undefined])
  assert.deepEqual(first('Listing'), ['listing', undefined, undefined])
})

const cashOffer = 'Offer for Pat Test'

/** Answers each question by what it asks, so the test follows the chat rather than a fixed order. */
function answerOffer(s: Session, first: string, extra: [RegExp, string][] = []) {
  const answers: [RegExp, string][] = [...extra,
    [/Email and cell for/, 'pat@example.com 843-555-0101'], [/address/i, '100 Test St, Pawleys Island SC 29585'], [/county/i, 'Georgetown'], [/tax map/i, 'skip'], [/year/i, '1990'],
    [/Offer price/, '425k'], [/How are they paying/, 'cash'], [/proof of funds/i, 'skip'], [/appraised value/, 'no'], [/buyer's own property/, 'no'], [/closing date/i, '2/12/2027'],
    [/expire/i, 'Jan 5 at 5pm'], [/earnest money|holds/i, 'skip'], [/due diligence/i, 'skip'], [/seller paying/i, 'skip'], [/closing attorney/i, 'skip'],
    [/Who is the listing agent/, 'Lee Example'], [/What brokerage/, 'Example Realty'], [/listing agent/i, 'skip'], [/Who are the sellers/, 'skip'], [/deed/i, 'same'],
    [/How long is the buyer agency/, '6'], [/What is your fee/, '3'], [/ask the seller/, 'yes'], [/protection period/i, '90']]
  let r = say(s, first)
  const asked = [r.message]
  while (s.stage !== 'review') {
    const a = answers.find(([q]) => q.test(r.message.split('\n').filter(l => l.includes('?')).at(-1) ?? r.message))
    assert.ok(a, `no answer for: ${r.message}`)
    r = say(s, a![1]); asked.push(r.message)
    assert.ok(asked.length < 45, `stuck on: ${r.message}`)
  }
  return { summary: r.message, asked }
}

test('cash offer: asked only what applies, skips are allowed, approved plan out', () => {
  const s = start(), { summary, asked } = answerOffer(s, cashOffer)
  assert.ok(!asked.slice(0, -1).some(q => /financing|loan|lender/i.test(q.replace(/^\d .*/gm, ''))), 'a cash offer must not ask about a loan')
  assert.match(summary, /\$425,000/)
  const plan = say(s, 'yes').approved!
  assert.deepEqual(plan.packets.map(p => p.id), ['buyer-offer'])
  assert.equal(hasStop(plan.findings), false)
  assert.equal(plan.values.closingDate, '02/12/2027')
  assert.equal(plan.values.offerExpiresDate, '01/05/2027')
  assert.equal(plan.values.deedNames, 'Pat Test')
  assert.equal(createDraftRequest(plan, tenant, 'x').status, 'created')
})

test('financed offer on an older home: loan questions asked and lead paint added', () => {
  const s = start(), { asked } = answerOffer(s, cashOffer, [[/How long is the loan/, '30'], [/year/i, '1965'], [/How are they paying/, 'financed'], [/contingent on financing/, 'yes'], [/kind of loan/i, 'conventional'], [/Largest loan/, '80'], [/apply for the loan/, '1/8/2027'], [/approval letter/, '1/22/2027'], [/lender/i, 'skip']])
  assert.ok(asked.some(q => /What kind of loan/.test(q)))
  const plan = say(s, 'yes').approved!
  assert.deepEqual(plan.packets.map(p => p.id), ['buyer-offer', 'offer-lead-paint'])
  assert.equal(plan.values.loanMaxPct, '80')
})

test('offer: Option A or B is asked only when the seller pays costs, and again when that amount changes', () => {
  assert.ok(!answerOffer(start(), cashOffer).asked.some(q => /Option A/.test(q)))
  const s = start(), { asked, summary } = answerOffer(s, cashOffer, [[/toward your fee/, '4000'], [/seller paying/i, '6000']])
  assert.ok(asked.some(q => /seller's \$6,?000 can go toward your fee/.test(q)))
  assert.match(summary, /up to \$4,000 \(Option A\)/)
  say(s, /(\d+)\. Seller pays/.exec(summary)![1]!)
  assert.match(say(s, '3000').message, /toward your fee/)
  assert.match(say(s, '3500').message, /more than/)
  assert.match(say(s, 'none').message, /none \(Option B\)/)
  const plan = say(s, 'yes').approved!
  assert.deepEqual(plan.initials, ['optionB'])
  assert.equal(plan.values.brokerCredit, undefined)
})

test('an offer cannot close on a weekend', () => {
  const s = start(), r = { last: '' }
  const done = answerOffer(s, cashOffer)
  say(s, /(\d+)\. Closing date:/.exec(done.summary)![1]!)
  r.last = say(s, '2/13/2027').message
  assert.match(r.last, /weekend|weekday|Saturday/i)
  assert.equal(say(s, 'yes').approved, undefined)
})

test('offer: the five extras are never asked, and can be set, skipped and cleared from the summary', () => {
  const s = start(), { summary, asked } = answerOffer(s, cashOffer)
  assert.ok(!asked.slice(0, -1).some(q => /CL-100|personal property|dispute|address or email for notices/i.test(q.replace(/^\d+\. .*/gm, ''))))
  const pick = (label: string, ...answers: string[]) => say(s, new RegExp(`(\\d+)\\. ${label}`).exec(say(s, '99').message + summaryNow())![1]!, ...answers).message
  let shown = summary
  const summaryNow = () => shown
  for (const label of ['Personal property', "Seller's notice address", 'Termite report', 'Escrow dispute fee']) assert.match(summary, new RegExp(`${label}.*: left blank`))
  shown = pick('Personal property', 'None. Property sold as-is.')
  shown = pick('Escrow dispute fee', '95')
  assert.match(pick('Termite report', 'maybe'), /NOT CONTINGENT, BUYER or SELLER/)
  assert.match(say(s, 'seller').message, /How many days before closing/)
  shown = say(s, '15').message
  assert.match(shown, /contingent; seller pays, picks the inspector and delivers/)
  shown = pick('Due diligence deadline', '10 days', 'skip')
  assert.match(shown, /Due diligence deadline: 10 days after Effective Date/)
  shown = pick("Seller's notice address", 'skip')
  assert.match(shown, /Seller's notice address: left blank/)
  const plan = say(s, 'yes').approved!
  assert.equal(plan.values.personalProperty, 'None. Property sold as-is.')
  assert.equal(plan.values.escrowDisputeFee, '95')
  assert.equal(plan.values.cl100SellerPays, 'X')
  assert.equal(plan.values.cl100Days, '15')
  assert.equal(plan.values.sellerNotice, undefined)
})
