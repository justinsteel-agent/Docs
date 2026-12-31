/** Turns the facts from a conversation into a complete plan for one draft, plus every rule finding. */
import { getPacketDefinition } from './definitions.ts'
import type { Facts, FieldDef, Finding, PacketDef, Plan, Property, Signer, Tenant } from './types.ts'

const stop = (rule: string, message: string): Finding => ({ severity: 'stop', rule, message })
const warn = (rule: string, message: string): Finding => ({ severity: 'warn', rule, message })

export function parseDate(value: unknown): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''))
  if (!m) return undefined
  const d = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? undefined : d
}
export const showDate = (d: Date) =>
  `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()}`

/** Aug 31 plus 6 months is the last day of February, never early March. */
export function addMonths(d: Date, months: number): Date {
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d.getUTCDate(), last)))
}

export const streetLine = (p: Property) => (p.unit ? `${p.street}, Unit ${p.unit}` : p.street)
const at = (obj: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj)

function computed(name: string, facts: Facts, tenant: Tenant, clients: Signer[]): unknown {
  const { intake, property } = facts
  const months = Number(intake.termMonths)
  const from = (key: string) => {
    const d = parseDate(intake[key])
    return d && Number.isInteger(months) && months > 0 ? showDate(addMonths(d, months)) : undefined
  }
  const explicitEnd = () => { const d = parseDate(intake.endDate); return d && showDate(d) }
  switch (name) {
    case 'clientNames': return clients.map(s => s.name.trim()).join(' and ')
    case 'deedNames': return intake.deedNames ?? clients.map(s => s.name.trim()).join(' and ')
    // Assumes the whole deposit comes after the offer, on the date given. With no date only the total is written.
    case 'earnestLater': return intake.earnestDate ? intake.earnestMoney : undefined
    case 'leadPaintMark': return property?.yearBuilt !== undefined && property.yearBuilt < 1978 ? 'X' : undefined
    case 'propertyFull': return property && `${streetLine(property)}, ${property.city}, ${property.state} ${property.zip}`
    case 'ownerAddress': return intake.ownerAddress === 'same' ? computed('propertyFull', facts, tenant, clients) : intake.ownerAddress
    // The listing term runs from the MLS go-live date, matching the packet's own term language.
    case 'listingEndDate': return explicitEnd() ?? from('mlsDate')
    case 'buyerEndDate': return explicitEnd() ?? from('startDate')
    case 'mlsByTerm': { const d = parseDate(intake.mlsDate); return d && `To be listed in ${tenant.settings.mlsName} by ${showDate(d)} EOD.` }
    case 'termLengthTerm': return months > 0 ? `Term ends ${months} month${months === 1 ? '' : 's'} after the ${tenant.settings.mlsName} go-live date.` : undefined
    default: throw new Error(`Unknown computed value "${name}".`)
  }
}

/** A deadline that starts when the contract does, in the form's own words. */
export const AFTER_EFFECTIVE = /^(\d{1,3}) days? after Effective Date$/

export function format(def: FieldDef, raw: unknown): { value?: string; error?: string } {
  const text = String(raw).trim()
  const num = Number(text.replace(/[$,%\s]/g, ''))
  switch (def.type) {
    case 'money': return num > 0 ? { value: num.toLocaleString('en-US', { maximumFractionDigits: 2 }) } : { error: 'is not a valid dollar amount' }
    case 'percent': return Number.isFinite(num) && text !== '' && num >= 0 && num <= 15 ? { value: String(num) } : { error: 'must be a percentage from 0 to 15' }
    case 'integer': return Number.isInteger(num) && num >= 0 ? { value: String(num) } : { error: 'must be a whole number' }
    case 'choice': return def.options?.includes(text) ? { value: text } : { error: `must be one of: ${def.options?.join(', ')}` }
    case 'date': {
      if (def.relative && AFTER_EFFECTIVE.test(text)) return { value: text }
      if (/^\d{2}\/\d{2}\/\d{4}$/.test(text)) return { value: text } // already computed and formatted
      const d = parseDate(text)
      if (!d) return { error: 'is not a real date' }
      if (def.weekday && [0, 6].includes(d.getUTCDay())) return { error: 'falls on a weekend' }
      return { value: showDate(d) }
    }
    default: return { value: text }
  }
}

const normalName = (s: string) => s.toLowerCase().replace(/[^\p{L}]/gu, '')

function checkSigners(signers: Record<string, Signer>, packet: PacketDef): Finding[] {
  const out: Finding[] = []
  for (const role of packet.roles) {
    const s = signers[role.key]
    if (!s) { if (role.required) out.push(stop('signer-missing', `${role.label} is missing.`)); continue }
    if (!s.name.trim()) out.push(stop('signer-name', `${role.label} has no name.`))
    if (!s.email?.trim()) out.push(stop('signer-email', `${s.name || role.label} has no email. They must sign on paper, or give an email to sign in DocuSign.`))
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email.trim())) out.push(stop('signer-email', `${s.name}'s email address is not valid.`))
  }
  const listed = Object.entries(signers)
  listed.forEach(([, a], i) => listed.slice(i + 1).forEach(([, b]) => {
    if (a.email && b.email && a.email.trim().toLowerCase() === b.email.trim().toLowerCase())
      out.push(stop('one-recipient-per-person', `${a.name} and ${b.name} share one email address. Each person needs their own.`))
    else if (a.name.trim() && normalName(a.name) === normalName(b.name))
      out.push(stop('one-recipient-per-person', `${a.name} appears in two signer roles. One person can only be one signer.`))
  }))
  return out
}

/** South Carolina scope and year-built rules. */
function checkProperty(p: Property | undefined): Finding[] {
  if (!p) return [stop('property', 'The property address is missing.')]
  const out: Finding[] = []
  if (p.state.trim().toUpperCase() !== 'SC')
    out.push(stop('sc-only', 'This property is outside South Carolina. The app only writes South Carolina forms. Refer it to an agent licensed in that state.'))
  if (!p.confirmed.includes('address')) out.push(stop('address-unverified', 'Confirm the property address, including any unit number.'))
  if (!p.yearBuilt) out.push(stop('year-built', 'Year built is unknown. It decides whether lead-based paint forms are required.'))
  else if (!p.confirmed.includes('yearBuilt')) out.push(stop('year-built', `Confirm the home was built in ${p.yearBuilt}. It decides whether lead-based paint forms are required.`))
  if (p.taxMap && !p.confirmed.includes('taxMap')) out.push(warn('tax-map', 'The tax map number is unverified, so it was left blank.'))
  return out
}

const applies = (when: string, p?: Property) => {
  if (when !== 'yearBuilt<1978') throw new Error(`Unknown condition "${when}".`)
  return p?.yearBuilt !== undefined && p.yearBuilt < 1978
}

/** A template goes stale when the association revises a form, so a person must keep confirming the editions. */
function checkEditions(packet: PacketDef, tenant: Tenant, today: string): Finding[] {
  if (!packet.editionCheckDays) return []
  const confirmed = parseDate(tenant.docusign.packets[packet.id]?.editionsConfirmed), now = parseDate(today)
  const age = confirmed && now ? (now.getTime() - confirmed.getTime()) / 86_400_000 : NaN
  if (age >= 0 && age <= packet.editionCheckDays) return []
  return [stop('editions', `The ${packet.name} forms ${confirmed ? `were last checked ${showDate(confirmed)}` : 'have not been checked'}. Confirm in the DocuSign Form Library that they are still the current editions. That is needed every ${packet.editionCheckDays} days.`)]
}

/** Compares an intake answer with a condition such as "bonus=yes" or "paymentType!=cash". Nothing answered never matches. */
const answered = (condition: string, intake: Facts['intake']) => {
  const [, key, not, value] = /^(\w+)(!?)=(.*)$/.exec(condition) as unknown as [string, string, string, string]
  return intake[key] !== undefined && (intake[key] === value) !== !!not
}

export function buildPlan(facts: Facts, tenant: Tenant, today = new Date().toISOString().slice(0, 10)): Plan {
  const main = structuredClone(getPacketDefinition(facts.packet))
  main.documents = main.documents.filter(d => !d.when || applies(d.when, facts.property))
  const packets = [main, ...main.addOns.filter(a => applies(a.when, facts.property)).map(a => getPacketDefinition(a.packet))]

  const signers: Record<string, Signer> = {}
  for (const role of main.roles) { const s = facts.signers[role.key]; if (s) signers[role.key] = s }
  const clients = main.roles.filter(r => r.kind === 'client').flatMap(r => signers[r.key] ?? [])
  const agentRole = main.roles.find(r => r.kind === 'agent')!
  const agent = signers[agentRole.key]

  const findings = [...checkSigners(signers, main), ...checkEditions(main, tenant, today)]
  for (const key of Object.keys(facts.signers))
    if (facts.signers[key] && !main.roles.some(r => r.key === key)) findings.push(stop('signer-role', `This packet has no "${key}" signer.`))
  if (main.needsProperty) findings.push(...checkProperty(facts.property))
  // Read the other side's agent from intake so both sides can never be the same person.
  if (agent && facts.intake.listingAgentName && normalName(String(facts.intake.listingAgentName)) === normalName(agent.name))
    findings.push(stop('separate-agents', "The Listing Agent and the Buyer's Agent must be different people."))

  const values: Record<string, string> = {}
  for (const packet of packets) for (const def of packet.fields) {
    const [kind, path] = def.source.split(/:(.*)/) as [string, string]
    let raw: unknown
    if (def.when && !answered(def.when, facts.intake)) {
      const given = facts.intake[path]
      if (given !== undefined && String(given).trim() !== '') findings.push(stop('contradiction', `${def.label} was given, but it only applies when ${def.when.replace('!=', ' is not ').replace('=', ' is ')}.`))
      continue
    }
    if (kind === 'intake') raw = facts.intake[path]
    else if (kind === 'tenant') raw = at(tenant.settings, path)
    else if (kind === 'agent') raw = at(agent, path)
    else if (kind === 'crm' || kind === 'client1') raw = at(clients[0], path)
    else if (kind === 'client2') raw = at(clients[1], path)
    else if (kind === 'mark') raw = answered(path, facts.intake) ? 'X' : undefined
    else if (kind === 'fixed') raw = path
    else if (kind === 'computed') raw = computed(path, facts, tenant, clients)
    else if (kind === 'property') {
      raw = path === 'street' ? facts.property && streetLine(facts.property) : at(facts.property, path === 'streetOnly' ? 'street' : path)
      if (path === 'taxMap' && !facts.property?.confirmed.includes('taxMap')) raw = undefined
    } else throw new Error(`Unknown source "${def.source}".`)

    if (raw === undefined || raw === null || String(raw).trim() === '') {
      if (def.required) findings.push(stop('missing', `Still needed: ${def.label}.`))
      else if (/^(intake|agent):/.test(def.source) && !def.key.startsWith('extraTerm')) findings.push(warn('blank', `${def.label} will be left blank.`))
      continue
    }
    const { value, error } = format(def, raw)
    if (error) { findings.push(stop('invalid', `${def.label} ${error}.`)); continue }
    // Case-sensitive so "nc" inside words and names is untouched.
    if (def.type === 'text' && /\bNC\b/.test(value!)) findings.push(stop('new-construction', `${def.label}: write "New Construction" in full, never "NC".`))
    if (def.fits && value!.length > def.fits) findings.push(warn('too-long', `${def.label} may run past its line on the form. Check it in DocuSign before sending.`))
    values[def.key] = value!
  }

  if (main.id === 'buyer-agency' && facts.intake.bonus === 'yes' && !!values.bonusPct === !!values.bonusAmount)
    findings.push(stop('missing', 'Give the seller-paid bonus as a percentage or a dollar amount, not both.'))

  if (facts.intake.adminFeeTreatment === 'sole' && Number(values.buyerBrokerFeePct) > 0)
    findings.push(stop('contradiction', `The administrative fee is marked as the only fee, but there is also a ${values.buyerBrokerFeePct}% broker fee.`))

  const start = parseDate(facts.intake.startDate), end = values.endDate
  if (start && end) {
    const [mm, dd, yy] = end.split('/').map(Number)
    if (Date.UTC(yy!, mm! - 1, dd!) <= start.getTime()) findings.push(stop('dates', 'The end date must be after the start date.'))
  }
  const mls = parseDate(facts.intake.mlsDate), months = Number(facts.intake.termMonths)
  if (main.id === 'listing' && facts.intake.endDate && mls && months > 0 && end !== showDate(addMonths(mls, months)))
    findings.push(stop('dates', `The end date (${end}) does not match ${months} months from the MLS date (${showDate(addMonths(mls, months))}).`))

  if (main.id === 'buyer-offer') {
    if (facts.intake.paymentType === 'cash' && facts.intake.loanContingent === 'yes') findings.push(stop('contradiction', 'A cash offer cannot be contingent on financing.'))
    const amount = (key: string) => Number(String(facts.intake[key] ?? 0).replace(/,/g, '')), option = facts.intake.brokerCreditOption
    if (amount('sellerPaidCosts') > 0 ? option !== 'A' && option !== 'B' : option !== undefined) findings.push(stop('broker-credit', "Option A or B goes with an amount the seller pays toward the buyer's costs. Give both or neither."))
    if (option === 'A' && !(amount('brokerCredit') > 0 && amount('brokerCredit') <= amount('sellerPaidCosts'))) findings.push(stop('broker-credit', 'The Option A amount must be more than zero and no more than the seller is paying.'))
    const closing = String(facts.intake.closingDate ?? '')
    if (parseDate(closing)) for (const [key, what] of [['offerExpiresDate', 'The offer expires'], ['dueDiligenceDeadline', 'The due diligence deadline is'], ['earnestDate', 'The earnest money is due'], ['loanApplyBy', 'The loan application is due'], ['loanApprovalBy', 'The loan approval letter is due'], ['proofOfFundsDate', 'The proof of funds is due']] as const)
{
      const given = String(facts.intake[key] ?? ''), days = AFTER_EFFECTIVE.exec(given)?.[1]
      // Counted from today, the earliest the contract could start.
      const due = days ? new Date(Date.parse(today) + Number(days) * 86_400_000).toISOString().slice(0, 10) : given
      if (due > closing) findings.push(stop('dates', `${what} after the closing date.`))
    }
  }

  return { packets, roles: main.roles, signers, values, findings, initials: (main.conditionalInitials ?? []).filter(c => answered(c.when, facts.intake)).map(c => c.key) }
}

export const hasStop = (findings: Finding[]) => findings.some(f => f.severity === 'stop')
