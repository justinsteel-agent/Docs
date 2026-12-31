/** Fills in client contact details from the CRM. Read-only: nothing here changes a CRM record. */
import { currentQuestion, fillFromCrm, toLookUp, whatsNext, type Reply, type Session } from './chat.ts'
import { converse, type AskModel } from './reader.ts'
import type { Signer, Tenant } from './types.ts'

/** Searches the CRM by name and returns its raw answer. */
export type FindPeople = (name: string) => Promise<unknown>

const plain = (t: unknown) => String(t ?? '').toLowerCase().replace(/[^\p{L} ]/gu, '').replace(/\s+/g, ' ').trim()

/** SureSend's search is loose, so only exact name matches with an email or phone count. */
export function matches(raw: unknown, name: string): Signer[] {
  const results = (raw as { results?: unknown } | null)?.results
  if (!Array.isArray(results)) return []
  const found = results.filter(p => p && plain(p.full_name || `${p.first_name} ${p.last_name}`) === plain(name)).map(p => {
    const d = String(p.phone ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
    const email = typeof p.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()) ? p.email.trim() : undefined
    return { name, ...(email && { email }), ...(d.length === 10 && { phone: `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` }) }
  }).filter(p => p.email || p.phone)
  return [...new Map(found.map(p => [`${p.email?.toLowerCase()} ${p.phone}`, p])).values()].slice(0, 9)
}

/** One turn of the chat, with the CRM filling in contact details it knows. If the CRM is down, the chat just asks. */
export async function talk(s: Session, text: string, tenant: Tenant, use: { ask?: AskModel; find?: FindPeople }): Promise<Reply> {
  const answer = await converse(s, text, tenant, use.ask)
  const roles = use.find ? toLookUp(s) : []
  if (!roles.length) return answer
  let changed = false
  for (const role of roles) {
    const name = s.facts.signers[role]!.name
    let found: Signer[]
    try { found = matches(await use.find!(name), name) } catch { continue }
    s.looked = { ...s.looked, [role]: name }
    if (found.length === 1) fillFromCrm(s, role, found[0]!)
    else if (found.length) s.choices = { ...s.choices, [role]: found }
    changed ||= found.length > 0
  }
  if (!changed) return answer
  const next = whatsNext(s, tenant)
  return { ...answer, message: [...(answer.head ?? []), answer.head || s.stage !== 'asking' ? next : currentQuestion(s)!].join('\n') }
}
