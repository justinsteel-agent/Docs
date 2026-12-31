/** The app's own DocuSign connection. It signs in with a key pair (JWT grant), so there is no password to store. */
import { createSign } from 'node:crypto'
import type { Call } from './draft.ts'
import type { Tenant } from './types.ts'

export interface Keys { integrationKey: string; userId: string; privateKey: string; authHost: string }

/** Secrets come only from the host's environment settings. */
export function keysFromEnv(env: Record<string, string | undefined>): Keys {
  const need = (name: string) => { const v = env[name]?.trim(); if (!v) throw new Error(`${name} is not set.`); return v }
  return {
    integrationKey: need('DOCUSIGN_INTEGRATION_KEY'), userId: need('DOCUSIGN_USER_ID'),
    privateKey: need('DOCUSIGN_PRIVATE_KEY').replace(/\\n/g, '\n'), authHost: env.DOCUSIGN_AUTH_HOST?.trim() || 'account.docusign.com',
  }
}

const b64 = (x: object) => Buffer.from(JSON.stringify(x)).toString('base64url')
export function signIn(k: Keys, nowSeconds: number): string {
  const body = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: k.integrationKey, sub: k.userId, aud: k.authHost, iat: nowSeconds, exp: nowSeconds + 3600, scope: 'signature impersonation' })}`
  return `${body}.${createSign('RSA-SHA256').update(body).sign(k.privateKey, 'base64url')}`
}

/** Error text carries only DocuSign's error code. Its messages can repeat client details, which must stay out of logs. */
async function problem(res: Response): Promise<string> {
  const body = await res.json().catch(() => ({})) as { errorCode?: unknown; error?: unknown }
  const code = String(body.errorCode ?? body.error ?? '')
  return /^\w{1,60}$/.test(code) ? `${code}, ${res.status}` : String(res.status)
}

export function connect(tenant: Tenant, keys: Keys, http: typeof fetch = fetch): Call {
  const base = `${tenant.docusign.baseUri}/restapi/v2.1/accounts/${tenant.docusign.accountId}`
  let token: { value: string; until: number } | undefined

  async function authorize(): Promise<string> {
    if (token && token.until > Date.now()) return token.value
    const res = await http(`https://${keys.authHost}/oauth/token`, {
      method: 'POST', signal: AbortSignal.timeout(15_000), headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signIn(keys, Math.floor(Date.now() / 1000)) }).toString(),
    })
    if (!res.ok) {
      const why = await problem(res)
      throw new Error(why.startsWith('consent_required') ? 'DocuSign needs its one-time permission for this app before it can create drafts.' : `DocuSign sign-in failed (${why}).`)
    }
    const { access_token, expires_in } = await res.json() as { access_token: string; expires_in: number }
    token = { value: access_token, until: Date.now() + (expires_in - 300) * 1000 }
    return token.value
  }

  return async (method, path, body) => {
    const authorization = `Bearer ${await authorize()}`
    for (let attempt = 1; ; attempt++) {
      let res: Response
      try {
        res = await http(base + path, { method, signal: AbortSignal.timeout(30_000), headers: { authorization, accept: 'application/json', ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) })
      } catch {
        if (method === 'GET' && attempt < 3) continue
        throw new Error(method === 'POST' ? 'DocuSign did not answer in time. Check your DocuSign drafts before trying again.' : 'DocuSign did not answer in time.')
      }
      if (res.ok) return await res.json().catch(() => ({}))
      // Only reads are repeated; repeating a write could do it twice.
      if (method === 'GET' && attempt < 3 && (res.status === 429 || res.status >= 500)) { await new Promise(r => setTimeout(r, attempt * 500)); continue }
      throw new Error(`DocuSign refused the request (${await problem(res)}).`)
    }
  }
}
