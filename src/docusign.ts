/**
 * Translates a plan into DocuSign requests and checks the draft that comes back.
 * The request shapes match the DocuSign connector and the eSignature REST API v2.1.
 * There is deliberately no function here that sends an envelope.
 */
import type { FieldDef, Finding, PacketMapping, Plan, Tenant } from './types.ts'
import { AFTER_EFFECTIVE, hasStop } from './plan.ts'

export interface Tab { tabId: string; tabLabel: string; documentId: string; pageNumber?: string; value?: string; selected?: string; required?: string; optional?: string; scaleValue?: string; xPosition?: string; yPosition?: string; width?: string; height?: string; fontSize?: string; bold?: string }
export interface Recipient {
  recipientId: string; roleName: string; name: string; email: string; routingOrder: string
  tabs?: { textTabs?: Tab[]; checkboxTabs?: Tab[]; signHereTabs?: Tab[]; initialHereTabs?: Tab[]; dateSignedTabs?: Tab[]; fullNameTabs?: Tab[] }
}
export interface DraftDocument { documentId: string; name: string; order: string; pages?: unknown[] }
export interface Draft { recipients: Recipient[]; documents: DraftDocument[] }

function mappings(plan: Plan, tenant: Tenant): PacketMapping[] {
  return plan.packets.map(p => {
    const m = tenant.docusign.packets[p.id]
    if (!m) throw new Error(`${p.name} has no DocuSign setup.`)
    if (m.status !== 'ready') throw new Error(m.blockedReason ?? `${p.name} is not ready to use.`)
    return m
  })
}

/** Request that creates the draft. Refuses while any stop is open. */
export function createDraftRequest(plan: Plan, tenant: Tenant, emailSubject: string) {
  if (hasStop(plan.findings)) throw new Error('Fix every stop before creating the draft.')
  return {
    status: 'created' as const,
    emailSubject,
    compositeTemplates: mappings(plan, tenant).map((m, i) => ({
      compositeTemplateId: String(i + 1),
      serverTemplates: [{ sequence: '1', templateId: m.templateId! }],
      inlineTemplates: [{
        sequence: '2',
        recipients: {
          signers: plan.roles.filter(r => plan.signers[r.key]).map(r => ({
            name: plan.signers[r.key]!.name.trim(), email: plan.signers[r.key]!.email!.trim(),
            recipientId: m.roles![r.key]!.recipientId, roleName: m.roles![r.key]!.roleName, routingOrder: String(r.routingOrder),
          })),
        },
      }],
    })),
  }
}

/** DocuSign keeps an unused role as a nameless signer, with required fields, so it must be removed. */
export function unusedRecipients(plan: Plan, tenant: Tenant, draft: Draft): string[] {
  const used = new Set(plan.roles.filter(r => plan.signers[r.key]).map(r => mappings(plan, tenant)[0]!.roles![r.key]!.roleName))
  return draft.recipients.filter(r => !used.has(r.roleName) && !r.name && !r.email).map(r => r.recipientId)
}

/** What a field holds now. A ticked box reads as X. */
const held = (def: FieldDef, t: Tab) => (def.type === 'checkbox' ? (t.selected === 'true' ? 'X' : '') : t.value ?? '')

function expectedFields(plan: Plan, tenant: Tenant, draft: Draft) {
  const maps = mappings(plan, tenant)
  return plan.packets.flatMap((p, i) => {
    const m = maps[i]!
    const holder = m.fieldRole && draft.recipients.find(r => r.roleName === m.roles![m.fieldRole!]!.roleName)
    return p.fields.flatMap(def => def.documents.map(docKey => {
      const documentId = draft.documents.find(d => d.name === m.documents![docKey])?.documentId
      const tabs = (holder && holder.tabs?.[def.type === 'checkbox' ? 'checkboxTabs' : 'textTabs'] || []).filter(t => t.tabLabel === m.fields![def.key] && t.documentId === documentId)
      return { def, docKey, recipientId: holder ? holder.recipientId : '', tabs, value: plan.values[def.key] ?? '' }
    }))
  })
}

/** Initial boxes a deal needs that the template leaves optional, such as a retainer fee. */
function neededInitials(plan: Plan, tenant: Tenant, draft: Draft) {
  const m = mappings(plan, tenant)[0]!
  return plan.roles.filter(r => r.kind === 'client' && plan.signers[r.key]).flatMap(r => plan.initials.map(key => {
    const rec = draft.recipients.find(x => x.roleName === m.roles![r.key]!.roleName)
    const label = plan.packets[0]!.conditionalInitials!.find(c => c.key === key)!.label
    return { key, roleKey: r.key, role: r.label, label, recipientId: rec?.recipientId ?? '', tab: rec?.tabs?.initialHereTabs?.find(t => t.tabLabel === m.conditionalInitials![key]) }
  }))
}

/** Initial boxes to add to a new draft, so an option the deal does not use never has a box. */
export function addedInitials(plan: Plan, tenant: Tenant, draft: Draft) {
  const m = mappings(plan, tenant)[0]!
  return neededInitials(plan, tenant, draft).flatMap(({ key, roleKey, recipientId, tab }) => {
    const at = m.placedInitials?.[key], documentId = at && draft.documents.find(d => d.name === m.documents![at.document])?.documentId
    if (!at || tab || !documentId || !recipientId || !at.x[roleKey]) return []
    return [{ recipientId, tabs: { initialHereTabs: [{ documentId, pageNumber: at.page, xPosition: at.x[roleKey]!, yPosition: at.y, tabLabel: m.conditionalInitials![key]!, optional: 'false', scaleValue: '0.5' }] } }]
  })
}

/** Values to write, per recipient. A field missing from the form is an error, never skipped. */
export function fillRequests(plan: Plan, tenant: Tenant, draft: Draft) {
  const byRecipient = new Map<string, { textTabs?: { tabId: string; value: string; fontSize?: string }[]; checkboxTabs?: { tabId: string; selected: string }[] }>()
  for (const f of expectedFields(plan, tenant, draft)) {
    if (!f.tabs.length) throw new Error(`The form has no "${f.def.label}" field on ${f.docKey}. The DocuSign template has changed.`)
    for (const t of f.tabs) if (held(f.def, t) !== f.value) {
      const tabs = byRecipient.get(f.recipientId) ?? {}
      if (f.def.type === 'checkbox') (tabs.checkboxTabs ??= []).push({ tabId: t.tabId, selected: String(f.value === 'X') })
      else (tabs.textTabs ??= []).push({ tabId: t.tabId, value: f.value, ...(f.def.relative && AFTER_EFFECTIVE.test(f.value) && { fontSize: f.def.relative }) })
      byRecipient.set(f.recipientId, tabs)
    }
  }
  const requests: { recipientId: string; tabs: { textTabs?: { tabId: string; value: string; fontSize?: string }[]; checkboxTabs?: { tabId: string; selected: string }[]; initialHereTabs?: { tabId: string; optional: string; scaleValue: string }[] } }[] =
    [...byRecipient].map(([recipientId, tabs]) => ({ recipientId, tabs }))
  const required = new Map<string, { tabId: string; optional: string; scaleValue: string }[]>()
  for (const { key, role, label, recipientId, tab } of neededInitials(plan, tenant, draft)) {
    if (!tab && mappings(plan, tenant)[0]!.placedInitials?.[key]) continue // added to the draft separately
    if (!tab) throw new Error(`${role} has nowhere to initial for: ${label}. The DocuSign template has changed.`)
    // DocuSign resets the box to full size on any update that leaves the scale out.
    if (tab.optional !== 'false') required.set(recipientId, [...(required.get(recipientId) ?? []), { tabId: tab.tabId, optional: 'false', scaleValue: tab.scaleValue! }])
  }
  for (const [recipientId, initialHereTabs] of required) requests.push({ recipientId, tabs: { initialHereTabs } })
  return requests
}

/** Reads the finished draft back from DocuSign and proves it matches the plan. */
export function checkDraft(plan: Plan, tenant: Tenant, draft: Draft): Finding[] {
  const maps = mappings(plan, tenant)
  const out: Finding[] = []
  const stop = (rule: string, message: string) => out.push({ severity: 'stop', rule, message })

  const wanted = plan.packets.flatMap((p, i) => p.documents.map(d => maps[i]!.documents![d.key]))
  const actual = [...draft.documents].sort((a, b) => Number(a.order) - Number(b.order)).map(d => d.name)
  if (JSON.stringify(wanted) !== JSON.stringify(actual)) stop('documents', `Documents do not match the packet. Expected: ${wanted.join('; ')}. Found: ${actual.join('; ')}.`)

  const roles = plan.roles.filter(r => plan.signers[r.key])
  if (draft.recipients.length !== roles.length) stop('recipients', `The draft has ${draft.recipients.length} signers but should have ${roles.length}.`)
  for (const r of roles) {
    const s = plan.signers[r.key]!, rec = draft.recipients.find(x => x.roleName === maps[0]!.roles![r.key]!.roleName)
    if (!rec) { stop('recipients', `${r.label} is not on the draft.`); continue }
    if (rec.name !== s.name.trim() || rec.email.toLowerCase() !== s.email?.trim().toLowerCase()) stop('recipients', `${r.label} on the draft does not match ${s.name}.`)
    if (rec.routingOrder !== String(r.routingOrder)) stop('routing', `${r.label} signs in the wrong order.`)

    plan.packets.forEach((p, i) => {
      for (const d of p.documents) {
        const id = draft.documents.find(x => x.name === maps[i]!.documents![d.key])?.documentId
        if (maps[i]!.signatures![d.key]?.includes(r.key) && !rec.tabs?.signHereTabs?.some(t => t.documentId === id))
          stop('signature', `${r.label} has nowhere to sign on ${d.title}.`)
      }
      for (const rule of p.standing.filter(x => x.by === r.kind)) {
        const label = maps[i]!.standing![rule.key]
        const found = rule.by === 'client' ? rec.tabs?.initialHereTabs?.some(t => t.tabLabel === label) : rec.tabs?.textTabs?.some(t => t.tabLabel === label && t.value === 'X')
        if (!found) stop('standing-rule', `${rule.label} is not set for ${r.label}.`)
      }
    })
  }

  for (const f of expectedFields(plan, tenant, draft)) {
    if (!f.tabs.length) stop('fields', `The form has no "${f.def.label}" field on ${f.docKey}.`)
    for (const t of f.tabs) if (held(f.def, t) !== f.value) stop('fields', `${f.def.label} on ${f.docKey} says "${held(f.def, t)}" but should say "${f.value}".`)
  }
  for (const { role, label, tab } of neededInitials(plan, tenant, draft)) {
    if (tab?.optional !== 'false') stop('initials', `${role} is not required to initial for: ${label}.`)
    else if (Number(tab.scaleValue) >= 1) stop('initials', `The initials box for ${role} on ${label} is oversized and would overlap the form.`)
  }
  for (const key of Object.keys(maps[0]!.placedInitials ?? {})) {
    const name = maps[0]!.conditionalInitials![key]!
    if (!plan.initials.includes(key) && draft.recipients.some(r => r.tabs?.initialHereTabs?.some(t => t.tabLabel === name))) stop('initials', `There is a box for ${name}, which this deal does not use.`)
  }
  const agent = plan.signers[plan.roles.find(r => r.kind === 'agent')!.key], printed = maps[0]!.printedAgent
  if (agent && printed && !agent.name.includes(printed))
    out.push({ severity: 'warn', rule: 'printed-agent', message: `These blank forms are preprinted with ${printed} as the REALTOR, but the agent is ${agent.name}.` })
  for (const rec of draft.recipients) for (const t of rec.tabs?.textTabs ?? []) {
    if (/_{3,}/.test(t.value ?? '')) stop('blank-line', `"${t.tabLabel}" still has an unfilled blank line.`)
    if (t.required === 'true' && !t.value) stop('required', `"${t.tabLabel}" is required and empty.`)
  }
  if (plan.packets.some(p => p.id === 'listing-lead-paint'))
    out.push({ severity: 'warn', rule: 'lead-paint', message: 'Lead paint: DocuSign does not force the seller to initial the knowledge and records choices. Check both are initialed before filing.' })
  if (plan.packets[0]!.id === 'buyer-offer') out.push(...offerReminders(plan))
  return out
}

/** Parts of an offer the chat does not settle, so the agent has to look at them before signing. */
function offerReminders(plan: Plan): Finding[] {
  const v = plan.values, say: string[] = []
  if (v.saleContingent === 'yes') say.push("The offer depends on the sale of the buyer's property. Add SCR 504 and tick that it is attached.")
  if (v.loanType === 'fha' || v.loanType === 'va') say.push('FHA and VA loans need the FHA/VA Financing Addendum. Add it and tick that it is attached.')
  if (v.proofOfFunds === 'attached') say.push('Proof of funds is marked as attached. Add it to the draft.')
  if (v.leadPaintAttached) say.push('Lead paint: DocuSign does not force the buyer to initial the records and inspection choices. Check both. The seller side of that form comes back from the listing agent.')
  const cl100 = v.cl100Contingent || v.cl100NotContingent ? '' : ' CL-100,'
  say.push(`Boxes I do not ask about are yours to tick when you sign first: HOA fees and assessments,${cl100} property condition disclosure, escrow interest, and the page 9 boxes if someone signs for a buyer, such as under a power of attorney.`)
  return say.map(message => ({ severity: 'warn', rule: 'offer', message }))
}
