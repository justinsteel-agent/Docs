import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, createVerify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { steelGroup } from '../src/definitions.ts'
import { buildPlan } from '../src/plan.ts'
import { assertDraftOnly, draftMessage, makeDraft, subjectFor, type Call } from '../src/draft.ts'
import { connect, keysFromEnv, signIn } from '../src/docusign-api.ts'
import type { Draft, Tab } from '../src/docusign.ts'
import { buyerFacts, listingFacts } from './facts.ts'

const tenant = steelGroup(), id = '11111111-2222-3333-4444-555555555555'
/** Behaves like DocuSign for the calls a draft needs, starting from a real template draft. */
function fakeDocuSign(fixture: string, breakIt?: (method: string, path: string, draft: Draft) => unknown) {
  const draft: Draft = JSON.parse(readFileSync(new URL(`fixtures/${fixture}.json`, import.meta.url), 'utf8'))
  const log: string[] = [], state = { subject: '' }
  const call: Call = async (method, path, body) => {
    log.push(`${method} ${path.replace(id, 'ID')}`)
    const forced = breakIt?.(method, path, draft)
    if (forced !== undefined) return forced
    if (method === 'POST') { state.subject = (body as { emailSubject: string }).emailSubject; return { envelopeId: id, status: 'created' } }
    if (path.includes('include_tabs')) return structuredClone({ signers: draft.recipients })
    if (path.endsWith('/documents')) return { envelopeDocuments: [...draft.documents.map(d => ({ ...d, type: 'content' })), { documentId: 'certificate', name: 'Summary', type: 'summary', order: '999' }] }
    const rid = /recipients\/(\d+)/.exec(path)?.[1]
    if (method === 'DELETE') { draft.recipients = draft.recipients.filter(r => r.recipientId !== rid); return {} }
    if (rid) {
      const tabs = draft.recipients.find(r => r.recipientId === rid)!.tabs!
      for (const [kind, list] of Object.entries(body as Record<string, Tab[]>)) for (const t of list)
        Object.assign(tabs[kind as 'textTabs']!.find(x => x.tabId === t.tabId)!, kind === 'initialHereTabs' ? { scaleValue: '1' } : {}, t)
      return {}
    }
    state.subject = (body as { emailSubject: string }).emailSubject
    return {}
  }
  return { call, log, state }
}

test('an approved listing becomes a checked draft with the unused seller removed', async () => {
  const d = fakeDocuSign('listing-lead-paint-one-seller'), r = await makeDraft(buildPlan(listingFacts(), tenant), tenant, d.call)
  assert.equal(r.ok, true)
  assert.ok(d.log.includes('DELETE /envelopes/ID/recipients/3'))
  assert.equal(d.state.subject, 'Listing Agreement - 100 Test Street, Unit 4B - Keller Williams Pawleys Island')
  assert.match(draftMessage(r), /Nothing has been sent[\s\S]*Lead paint[\s\S]*send\/prepare\//)
})

test('an approved buyer agency becomes a checked draft', async () => {
  const d = fakeDocuSign('buyer-agency'), r = await makeDraft(buildPlan(buyerFacts(), tenant), tenant, d.call)
  assert.equal(r.ok, true)
  assert.equal(d.state.subject, 'Buyer Agency Agreement - Keller Williams Pawleys Island')
})

test('live proof: DocuSign\'s real answers on 2026-12-31 for one buyer with no extra fees', async () => {
  const f = buyerFacts(); delete f.signers.buyer2
  for (const k of Object.keys(f.intake)) if (/^(bonus|retainer|adminFee)./.test(k)) delete f.intake[k]
  Object.assign(f.intake, { bonus: 'no', retainer: 'no', adminFee: 'no', sellerMayPay: 'no' })
  const answers = JSON.parse(readFileSync(new URL('fixtures/live-one-buyer.json', import.meta.url), 'utf8')) as unknown[], calls: string[] = []
  const r = await makeDraft(buildPlan(f, tenant), tenant, async m => { calls.push(m); return answers.shift() })
  assert.equal(r.ok, true)
  assert.deepEqual(calls, ['POST', 'GET', 'GET', 'DELETE', 'PUT', 'GET', 'GET', 'PUT'])
})

test('a draft that comes back wrong or half done stays marked NOT READY', async () => {
  const ignored = fakeDocuSign('buyer-agency', (m, p) => (m === 'PUT' && p.endsWith('/tabs') ? {} : undefined))
  const wrong = await makeDraft(buildPlan(buyerFacts(), tenant), tenant, ignored.call)
  const dropped = fakeDocuSign('buyer-agency', (m, p) => { if (m === 'PUT' && p.endsWith('/tabs')) throw new Error('DocuSign did not answer in time.'); return undefined })
  const half = await makeDraft(buildPlan(buyerFacts(), tenant), tenant, dropped.call)
  for (const [r, d] of [[wrong, ignored], [half, dropped]] as const) {
    assert.equal(r.ok, false)
    assert.match(d.state.subject, /^NOT READY - /)
    assert.match(draftMessage(r), /do not send it/)
  }
})

test('a lost answer on create is not retried', async () => {
  const d = fakeDocuSign('buyer-agency', m => { if (m === 'POST') throw new Error('DocuSign did not answer in time. Check your DocuSign drafts before trying again.'); return undefined })
  const r = await makeDraft(buildPlan(buyerFacts(), tenant), tenant, d.call)
  assert.equal(d.log.length, 1)
  assert.match(draftMessage(r), /^The draft was not created|Check your DocuSign drafts/)
})

test('nothing is created while a stop is open', async () => {
  const f = buyerFacts(); delete f.intake.buyerBrokerFeePct
  const d = fakeDocuSign('buyer-agency')
  await assert.rejects(makeDraft(buildPlan(f, tenant), tenant, d.call), /Fix every stop/)
  assert.equal(d.log.length, 0)
})

test('sending, voiding and deleting are refused', () => {
  for (const [m, p, b] of [
    ['POST', '/envelopes', { status: 'sent' }], ['POST', '/envelopes', {}], ['PUT', `/envelopes/${id}`, { status: 'sent' }], ['PUT', `/envelopes/${id}`, { status: 'voided' }],
    ['PUT', `/envelopes/${id}`, { emailSubject: 'x', status: 'sent' }], ['PUT', `/envelopes/${id}`, { purgeState: 'x' }], ['PUT', `/envelopes/${id}?resend_envelope=true`, { emailSubject: 'x' }],
    ['PUT', '/folders/recyclebin', { envelopeIds: [id] }], ['DELETE', `/envelopes/${id}`, undefined], ['POST', `/envelopes/${id}/views/sender`, {}],
  ] as const) assert.throws(() => assertDraftOnly(m, p, b), /only creates and fills drafts/, `${m} ${p}`)
})

test('long addresses keep the subject inside DocuSign\'s limit', () => {
  const f = listingFacts(); f.property!.street = '1234 Extraordinarily Long Plantation Boulevard Extension'
  assert.equal(subjectFor(buildPlan(f, tenant), tenant), 'Listing Agreement - Keller Williams Pawleys Island')
})

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const env = { DOCUSIGN_INTEGRATION_KEY: 'key', DOCUSIGN_USER_ID: 'user', DOCUSIGN_PRIVATE_KEY: (privateKey.export({ type: 'pkcs1', format: 'pem' }) as string).replace(/\n/g, '\\n') }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

test('sign-in is a valid signed request, and missing settings are named', () => {
  const [h, b, sig] = signIn(keysFromEnv(env), 1000).split('.') as [string, string, string]
  assert.ok(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, sig, 'base64url'))
  assert.deepEqual(JSON.parse(Buffer.from(b, 'base64url').toString()), { iss: 'key', sub: 'user', aud: 'account.docusign.com', iat: 1000, exp: 4600, scope: 'signature impersonation' })
  assert.throws(() => keysFromEnv({}), /DOCUSIGN_INTEGRATION_KEY is not set/)
})

test('the connection signs in once, repeats reads only, and keeps client details out of errors', async () => {
  const seen: string[] = []; let failures = 0
  const http = (async (url: string, init: RequestInit) => {
    seen.push(`${init.method} ${new URL(url).pathname}`)
    if (url.includes('/oauth/')) return json(200, { access_token: 't', expires_in: 3600 })
    assert.equal((init.headers as Record<string, string>).authorization, 'Bearer t')
    if (init.method === 'GET') return failures++ ? json(200, { signers: [] }) : json(503, {})
    return json(400, { errorCode: 'INVALID_EMAIL', message: 'pat@example.com is bad' })
  }) as typeof fetch
  const call = connect(tenant, keysFromEnv(env), http)
  assert.deepEqual(await call('GET', '/x'), { signers: [] })
  await assert.rejects(call('POST', '/envelopes', {}), { message: 'DocuSign refused the request (INVALID_EMAIL, 400).' })
  assert.deepEqual(seen.map(x => x.split(' ')[0]), ['POST', 'GET', 'GET', 'POST'])
  const consent = connect(tenant, keysFromEnv(env), (async () => json(400, { error: 'consent_required' })) as typeof fetch)
  await assert.rejects(consent('GET', '/x'), /one-time permission/)
})
