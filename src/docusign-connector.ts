/**
 * Carries the draft requests over the agent's own DocuSign connection in Claude, for the chat page.
 * Same guarded requests as docusign-api.ts, so nothing here can send, void or delete an envelope either.
 */
import { assertDraftOnly, type Call } from './draft.ts'

export const CONNECTOR = 'Docusign'
/** Everything the page is allowed to use. The page's published permissions must match this list. */
export const TOOLS = ['createEnvelope', 'listRecipients', 'listEnvelopeDocuments', 'updateEnvelopeRecipients', 'updateEnvelopeTabs', 'updateEnvelope']
export type CallTool = (server: string, tool: string, input: unknown, options?: { cache: false }) => Promise<{ payload?: unknown }>

/** Turns a DocuSign web request into the matching connector tool and its input. */
export function toTool(accountId: string, method: string, path: string, body?: unknown): [string, Record<string, unknown>] {
  assertDraftOnly(method, path, body)
  const [, , envelopeId, part, recipientId] = path.replace(/\?.*/, '').split('/'), at = { accountId, envelopeId }
  if (method === 'POST' && !recipientId) return ['createEnvelope', { accountId, envelopeDefinition: body }]
  if (method === 'GET') return part === 'documents' ? ['listEnvelopeDocuments', at] : ['listRecipients', { ...at, include_tabs: 'true' }]
  if (method === 'DELETE') return ['updateEnvelopeRecipients', { ...at, recipientsToRemove: { signers: [{ recipientId }] } }]
  if (recipientId) return ['updateEnvelopeTabs', { ...at, action: method === 'POST' ? 'add' : 'update', recipientId, tabs: body }]
  return ['updateEnvelope', { ...at, envelopeUpdate: body }]
}

const CHECK = 'Check your DocuSign drafts before trying again.'
/** Failures where the request never reached DocuSign, and what the agent can do about each. */
const FIX: Record<string, string> = {
  needs_reauth: 'DocuSign needs you to sign in again. In Claude, open Settings, then Connectors, and reconnect DocuSign.',
  server_not_connected: 'DocuSign is not connected to your Claude account. In Claude, open Settings, then Connectors.',
  selection_required: 'You have more than one DocuSign connection in Claude. Choose the one for docs@thesteel.group.',
  approval_required: 'Claude needs your permission to use DocuSign. Try again and choose Allow.',
  consent_required: 'Claude needs your permission to use DocuSign. Try again and choose Allow.',
  not_in_manifest: 'This page is not allowed to use DocuSign. Reload the page, try again and choose Allow.',
  blocked_by_policy: 'This DocuSign action is turned off for this page. In Claude, check the DocuSign connector under Settings, then Connectors.',
  rate_limited: 'Too many requests at once. Wait a minute and try again.',
}
function explain(e: unknown, method: string): string {
  const { code = '', message = '' } = (e ?? {}) as { code?: string; message?: string }
  if (FIX[code]) return FIX[code]
  // Only DocuSign's error code is shown.
  const why = code === 'tool_error' ? /"errorCode":\s*"(\w{1,60})"/.exec(message)?.[1] : undefined
  if (why) return `DocuSign refused the request (${why}).`
  return method === 'POST' ? `DocuSign did not confirm the draft. ${CHECK}` : 'DocuSign did not answer.'
}

export function throughConnector(accountId: string, callTool: CallTool, pause = 1500): Call {
  return async (method, path, body) => {
    const [tool, input] = toTool(accountId, method, path, body)
    for (let attempt = 1; ; attempt++) {
      try {
        // Never cached: the final check must see what DocuSign holds right now.
        const { payload } = await callTool(CONNECTOR, tool, input, { cache: false })
        return typeof payload === 'string' ? JSON.parse(payload) : payload ?? {}
      } catch (e) {
        // Only reads are repeated; repeating a write could do it twice.
        const retry = e as { retryable?: boolean; retryAfterMs?: number } | undefined
        if (method === 'GET' && attempt === 1 && retry?.retryable) { await new Promise(r => setTimeout(r, retry.retryAfterMs ?? pause)); continue }
        throw new Error(explain(e, method))
      }
    }
  }
}
