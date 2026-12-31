/**
 * Turns an approved plan into a finished DocuSign draft: create, remove unused signers, fill, read back, check.
 * The draft is labeled NOT READY until every check passes, so a half-finished one is never mistaken for a good one.
 */
import { addedInitials, checkDraft, createDraftRequest, fillRequests, unusedRecipients, type Draft, type DraftDocument, type Recipient } from './docusign.ts'
import { hasStop } from './plan.ts'
import type { Finding, Plan, Tenant } from './types.ts'

/** Makes one DocuSign call. The path starts after the account, such as "/envelopes". */
export type Call = (method: string, path: string, body?: unknown) => Promise<unknown>

const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const ALLOWED = [
  ['POST', '/envelopes'], ['GET', `/envelopes/${ID}/recipients\\?include_tabs=true`], ['GET', `/envelopes/${ID}/documents`],
  ['DELETE', `/envelopes/${ID}/recipients/\\d+`], ['PUT', `/envelopes/${ID}/recipients/\\d+/tabs`], ['POST', `/envelopes/${ID}/recipients/\\d+/tabs`], ['PUT', `/envelopes/${ID}`],
] as const

/** The only calls this app may make. Anything that could send, void or delete an envelope is refused. */
export function assertDraftOnly(method: string, path: string, body?: unknown) {
  const known = ALLOWED.some(([m, p]) => m === method && new RegExp(`^${p}$`, 'i').test(path))
  const b = (body ?? {}) as Record<string, unknown>
  const creating = method === 'POST' && !path.includes('/recipients/')
  const renaming = method === 'PUT' && !path.includes('/recipients/')
  const placing = method === 'POST' && !creating
  if (!known || (placing && Object.keys(b).join() !== 'initialHereTabs') || (creating ? b.status !== 'created' : 'status' in b) || (renaming && Object.keys(b).join() !== 'emailSubject'))
    throw new Error('Refused: this app only creates and fills drafts.')
}

const NOT_READY = 'NOT READY - '
/** DocuSign allows 100 characters in a subject. */
export function subjectFor(plan: Plan, tenant: Tenant, label = ''): string {
  const firm = tenant.settings.brokerageName, main = plan.packets[0]!, name = main.id === 'buyer-offer' ? main.name : `${main.name} Agreement`
  const full = [name, plan.values.propertyStreet, firm].filter(Boolean).join(' - ')
  return label + ((NOT_READY + label + full).length <= 100 ? full : `${name} - ${firm}`)
}

async function readDraft(call: Call, id: string): Promise<Draft> {
  const [r, d] = await Promise.all([call('GET', `/envelopes/${id}/recipients?include_tabs=true`), call('GET', `/envelopes/${id}/documents`)])
  const recipients = (r as { signers?: Recipient[] }).signers, documents = (d as { envelopeDocuments?: (DraftDocument & { type?: string })[] }).envelopeDocuments
  if (!recipients || !documents) throw new Error('DocuSign sent back an answer this app does not recognize.')
  return { recipients, documents: documents.filter(x => x.type === 'content') }
}

export interface DraftResult {
  ok: boolean
  /** Missing only when DocuSign never confirmed creating a draft. */
  envelopeId?: string
  url?: string
  findings: Finding[]
  /** What DocuSign held when the finished draft was read back. */
  draft?: Draft
}

export async function makeDraft(plan: Plan, tenant: Tenant, call: Call, label = ''): Promise<DraftResult> {
  const guarded: Call = async (method, path, body) => { assertDraftOnly(method, path, body); return call(method, path, body) }
  const subject = subjectFor(plan, tenant, label)
  const request = createDraftRequest(plan, tenant, NOT_READY + subject)
  let envelopeId: string | undefined
  const failed = (message: string): DraftResult => ({ ok: false, ...(envelopeId && { envelopeId, url: draftUrl(envelopeId) }), findings: [{ severity: 'stop', rule: 'docusign', message }] })
  try {
    // Never retried: a lost answer could mean the draft exists, and trying again would make a second one.
    envelopeId = (await guarded('POST', '/envelopes', request) as { envelopeId?: string }).envelopeId
    if (!envelopeId) return failed('DocuSign did not confirm the draft. Check your DocuSign drafts before trying again.')
    const raw = await readDraft(guarded, envelopeId)
    for (const id of unusedRecipients(plan, tenant, raw)) await guarded('DELETE', `/envelopes/${envelopeId}/recipients/${id}`)
    for (const { recipientId, tabs } of addedInitials(plan, tenant, raw)) await guarded('POST', `/envelopes/${envelopeId}/recipients/${recipientId}/tabs`, tabs)
    for (const { recipientId, tabs } of fillRequests(plan, tenant, raw)) await guarded('PUT', `/envelopes/${envelopeId}/recipients/${recipientId}/tabs`, tabs)
    const done = await readDraft(guarded, envelopeId), findings = checkDraft(plan, tenant, done)
    if (hasStop(findings)) return { ok: false, envelopeId, url: draftUrl(envelopeId), findings, draft: done }
    await guarded('PUT', `/envelopes/${envelopeId}`, { emailSubject: subject })
    return { ok: true, envelopeId, url: draftUrl(envelopeId), findings, draft: done }
  } catch (e) {
    return failed(e instanceof Error ? e.message : 'DocuSign did not answer.')
  }
}
/** The fields screen. DocuSign shows filled-in values only there until a draft is sent; its other views and downloads look blank. */
const draftUrl = (id: string) => `https://apps.docusign.com/send/prepare/${id}/add-fields`

/** What to tell the agent when the draft is done, or is not. */
export function draftMessage(r: DraftResult): string {
  const notes = r.findings.filter(f => f.severity === (r.ok ? 'warn' : 'stop')).map(f => f.message)
  if (r.ok) return ['Your draft is ready. Nothing has been sent.', ...(r.draft ? [`It has ${r.draft.documents.length} forms with ${r.draft.recipients.flatMap(x => x.tabs?.textTabs ?? []).filter(t => t.value?.trim()).length} blanks filled in. DocuSign's own preview looks empty until a draft is sent.`] : []), ...(notes.length ? ['Check first:', ...notes.map(n => `- ${n}`)] : []), `Review and send it in DocuSign: ${r.url}`].join('\n')
  return [r.envelopeId ? 'The draft is not right, so do not send it. It is marked NOT READY in DocuSign.' : 'I could not confirm a draft.', ...notes.map(n => `- ${n}`), ...(r.url ? [r.url] : [])].join('\n')
}
