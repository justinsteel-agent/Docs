/**
 * The conversation that turns plain messages into approved facts for one packet.
 * It knows nothing about phones or DocuSign: text in, text out. It never creates or sends anything.
 */
import { getPacketDefinition } from './definitions.ts'
import { AFTER_EFFECTIVE, addMonths, buildPlan, format, parseDate, showDate } from './plan.ts'
import type { Facts, Plan, Signer, Tenant } from './types.ts'

export const OPENING = 'What can I help you draft today?'
export const CHOICES = 'I can do a BUYER AGENCY, a LISTING or a BUYER OFFER.'

export interface Session {
  stage: 'start' | 'asking' | 'review' | 'approved'
  agent: Signer
  /** Date the conversation is happening, YYYY-MM-DD in the agent's time zone. */
  today: string
  facts: Facts
  /** Steps finished with an answer that leaves no fact behind, such as "skip". */
  settled: string[]
  /** Things the agent said that have no place on these forms. Shown in the summary so nothing is dropped quietly. */
  notes?: string[]
  /** Client roles already looked up in the CRM, by the name that was searched. */
  looked?: Record<string, string>
  /** CRM contacts sharing a client's name; the agent picks one. */
  choices?: Record<string, Signer[]>
  /** Client roles whose contact details came from the CRM. */
  fromCrm?: string[]
  /** Step being changed from the summary; asked before anything else. */
  asking?: string
  /** Questions the agent wants to come back to. They are asked last. */
  later?: string[]
  /** The conversation so far, so a fact given earlier is never lost. */
  talk?: { who: 'agent' | 'assistant'; text: string }[]
  /** Property details found online, waiting for the agent to say they are right. */
  found?: Found
  /** Address already looked up. */
  searched?: string
}
export interface Found { zip?: string; county?: string; yearBuilt?: string; taxMap?: string }

interface Step {
  id: string; label: string
  /** Can be left blank with SKIP. */
  optional?: boolean
  when?: (s: Session) => boolean
  done: (s: Session) => boolean
  ask: (s: Session) => string
  /** Records the answer, or returns what to say when it cannot be used. */
  take: (text: string, s: Session) => string | undefined
  clear: (s: Session) => void
  show: (s: Session) => string
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
const wordsToDigits = (t: string) => t.replace(new RegExp(`\\b(${WORDS.join('|')})\\b`, 'gi'), w => String(WORDS.indexOf(w.toLowerCase())))
export const isYes = (t: string) => /^(y|yes|yep|yeah)[.!]?$/i.test(t.trim())
const isNo = (t: string) => /^(n|no|nope|none)[.!]?$/i.test(t.trim())
const iso = (d: Date) => d.toISOString().slice(0, 10)
const pretty = (value: unknown) => { const d = parseDate(value); return d ? showDate(d) : '' }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** Reads "today", "1/4", "1/4/27", "Jan 4 2027" or "2027-01-04". With no year, the next time that date comes around. */
export function readDate(text: string, today: string): string | undefined {
  const t = text.trim().toLowerCase().replace(/[.,]/g, ' ').replace(/\s+/g, ' ')
  const now = parseDate(today)!
  if (t === 'today') return today
  if (t === 'tomorrow') return iso(new Date(now.getTime() + 86_400_000))
  if (parseDate(t)) return t
  const named = /^([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(t)
  const slashed = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?$/.exec(t)
  const month = named ? MONTHS.indexOf(named[1]!.slice(0, 3)) + 1 : Number(slashed?.[1])
  const day = Number((named ?? slashed)?.[2]), year = (named ?? slashed)?.[3]
  if (!month || !day) return undefined
  const make = (y: number) => {
    const v = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    return parseDate(v) && v
  }
  if (year) return make(year.length === 2 ? 2000 + Number(year) : Number(year))
  const thisYear = make(now.getUTCFullYear())
  return thisYear && thisYear >= today ? thisYear : make(now.getUTCFullYear() + 1)
}

/** "John and Mary Smith" is John Smith and Mary Smith. The summary reads the names back for approval. */
export function readNames(text: string): string[] {
  const parts = text.replace(/[.!]+$/, '').split(/\s*(?:,|&|\band\b)\s*/i).map(p => p.trim().replace(/\s+/g, ' ')).filter(Boolean)
  const surname = parts.at(-1)?.split(' ').slice(1).join(' ')
  return parts.map(p => (p.includes(' ') || !surname ? p : `${p} ${surname}`)).map(p => p.replace(/(^|[\s'-])(\p{Ll})/gu, (_, a: string, b: string) => a + b.toUpperCase()))
}
const nameProblem = (names: string[]) =>
  !names.length || names.some(n => !n.includes(' ') || /[^\p{L}\s.'-]/u.test(n)) ? 'I need first and last names, like: John and Mary Smith.'
  : names.length > 2 ? 'I can only do one or two clients on this packet. Three or more needs a template change.'
  : names.length === 2 && names[0]!.toLowerCase() === names[1]!.toLowerCase() ? 'Those are the same name twice. Who are the two people?' : undefined

const readMoney = (text: string) => {
  const m = /^\$?\s*([\d,]+(?:\.\d+)?)\s*(k|m|thousand|million)?(?: dollars)?$/i.exec(text.trim())
  if (!m) return undefined
  const n = Number(m[1]!.replace(/,/g, '')) * (/^(k|t)/i.test(m[2] ?? '') ? 1000 : m[2] ? 1_000_000 : 1)
  return n > 0 ? Math.round(n * 100) / 100 : undefined
}

const has = (key: string) => (s: Session) => s.facts.intake[key] !== undefined
const drop = (...keys: string[]) => (s: Session) => { for (const k of keys) delete s.facts.intake[k] }

function valueStep(key: string, label: string, ask: string, show: (v: string) => string, read: (t: string, s: Session) => string | number | undefined, retry: string, when?: Step['when']): Step {
  return {
    id: key, label, when, done: has(key), ask: () => ask, clear: drop(key), show: s => show(String(s.facts.intake[key])),
    take: (t, s) => {
      const v = read(t, s)
      if (v === undefined) return retry
      // Some answers, such as the signing date, only feed a calculation and are not printed.
      const printed = getPacketDefinition(s.facts.packet).fields.find(f => f.source === `intake:${key}`)
      const error = printed && format(printed, v).error
      if (error) return `${label} ${error}.`
      s.facts.intake[key] = v
      return undefined
    },
  }
}
const readPercent = (t: string) => { const m = /^(\d+(?:\.\d+)?)\s*(%|percent)?$/i.exec(wordsToDigits(t.trim())); return m ? Number(m[1]) : undefined }
const readWhole = (t: string) => { const m = /^(\d+)\s*(days?)?$/i.exec(wordsToDigits(t.trim())); return m ? Number(m[1]) : undefined }
const percent = (key: string, label: string, ask: string) => valueStep(key, label, ask, v => `${v}%`, readPercent, 'Send a percentage, like 3 or 2.5.')
const yesNo = (key: string, label: string, ask: string, when?: Step['when']) => valueStep(key, label, `${ask} YES or NO.`, v => v, t => (isYes(t) ? 'yes' : isNo(t) ? 'no' : undefined), 'Please reply YES or NO.', when)
const money = (key: string, label: string, ask: string, when?: Step['when']) => valueStep(key, label, ask, v => `$${Number(v).toLocaleString('en-US')}`, readMoney, 'Send a dollar amount, like 500.', when)
const pick = (key: string, label: string, ask: string, options: [string, string][], when?: Step['when']) => valueStep(
  key, label, `${ask}\n${options.map(([, o], i) => `${i + 1} ${o}`).join('\n')}`, v => options.find(([k]) => k === v)?.[1] ?? v,
  t => (options[Number(t.trim()) - 1] ?? options.find(([k, o]) => [k, o].some(x => x.toLowerCase() === t.trim().toLowerCase())))?.[0],
  `Reply with a number from 1 to ${options.length}.`, when)
const day = (key: string, label: string, ask: string, when?: Step['when']) => valueStep(key, label, ask, v => pretty(v), (t, s) => {
  const d = readDate(t, s.today)
  return d && d >= s.today ? d : undefined
}, 'Send a date that is today or later, like 1/4 or Jan 4 2027.', when)

const SKIP = /^(skip|leave (it|that) blank|(i )?(don'?t|do not) (know|have)( (it|that|one))?( yet)?|not sure( yet)?|unknown|tbd)[.!]?$/i
/** Lets any question be skipped, which leaves it blank. Skipping also drops answers that only make sense with it. */
const maybe = (x: Step, ...with_: string[]): Step => ({
  ...x, optional: true, done: s => x.done(s) || s.settled.includes(x.id), ask: s => `${x.ask(s)} Or reply SKIP.`,
  take: (t, s) => {
    if (!SKIP.test(t.trim()) && !isNo(t)) return x.take(t, s)
    x.clear(s)
    drop(...with_)(s)
    s.settled = [...new Set([...s.settled, x.id])]
    return undefined
  },
  clear: s => { x.clear(s); s.settled = s.settled.filter(id => id !== x.id) },
  show: s => (x.done(s) ? x.show(s) : 'left blank'),
})
const line = (key: string, label: string, ask: string, max: number, when?: Step['when']): Step => ({
  id: key, label, when, done: has(key), ask: () => ask,
  take: (t, s) => {
    if (/\bNC\b/.test(t)) return 'Please write "New Construction" in full, never "NC".'
    if (t.trim().length > max) return `That will not fit on the line. Keep it under ${max} characters.`
    s.facts.intake[key] = t.trim().replace(/\s+/g, ' ')
    return undefined
  },
  clear: drop(key), show: s => String(s.facts.intake[key]),
})
/** A deadline as a date, or counted from the day the contract starts. */
const deadline = (key: string, label: string, ask: string, when?: Step['when']) => valueStep(key, label, `${ask} A date, or like 5 DAYS AFTER EFFECTIVE DATE.`, v => (AFTER_EFFECTIVE.test(v) ? v : pretty(v)), (t, s) => {
  const n = Number(/^(\d{1,3}) *(?:calendar )?days?(?: (?:after|from)(?: the)? effective(?: date)?)?[.!]?$/i.exec(wordsToDigits(t.trim()))?.[1])
  if (n) return n <= 120 ? `${n} day${n === 1 ? '' : 's'} after Effective Date` : undefined
  const d = readDate(t, s.today)
  return d && d >= s.today ? d : undefined
}, 'Send a date that is today or later, like 1/4, or a number of days, like 5 DAYS AFTER EFFECTIVE DATE.', when)
/** Never asked. The agent can mention it at any time, or pick its line from the summary. */
const extra = (x: Step): Step => ({
  ...x, optional: true, done: s => x.done(s) || s.asking !== x.id, ask: s => `${x.ask(s)} Or reply SKIP.`,
  take: (t, s) => {
    if (!SKIP.test(t.trim())) return x.take(t, s)
    x.clear(s)
    s.asking = undefined
    return undefined
  },
  show: s => (x.done(s) ? x.show(s) : 'left blank'),
})
/** An optional line. SKIP leaves it blank. */
const optional = (key: string, label: string, ask: string, max: number, when?: Step['when']) => maybe(line(key, label, ask, max, when))

const clientRoles = (s: Session) => getPacketDefinition(s.facts.packet).roles.filter(r => r.kind === 'client').map(r => r.key)

function setNames(s: Session, names: string[]) {
  clientRoles(s).forEach((r, i) => { if (names[i]) { if (s.facts.signers[r]?.name !== names[i]) s.facts.signers[r] = { name: names[i]! } } else delete s.facts.signers[r] })
}
const names = (what: string): Step => ({
  id: 'names', label: what, done: s => !!s.facts.signers[clientRoles(s)[0]!], ask: () => `Who are the ${what.toLowerCase()}? First and last names.`,
  take: (t, s) => { const n = readNames(t), bad = nameProblem(n); if (!bad) setNames(s, n); return bad },
  clear: s => { for (const r of clientRoles(s)) delete s.facts.signers[r] },
  show: s => clientRoles(s).flatMap(r => s.facts.signers[r]?.name ?? []).join(' and '),
})

/** Fills only what is still blank. An email another signer already uses is left out, since each person needs their own. */
export function fillFromCrm(s: Session, role: string, found: Signer) {
  const p = s.facts.signers[role]!
  const taken = Object.values(s.facts.signers).some(x => x && x !== p && x.email && x.email.toLowerCase() === found.email?.toLowerCase())
  const before = JSON.stringify(p)
  if (found.email && !taken) p.email ??= found.email
  if (found.phone) p.phone ??= found.phone
  if (JSON.stringify(p) !== before) s.fromCrm = [...new Set([...(s.fromCrm ?? []), role])]
}
/** Clients still missing contact details whose name has not been looked up yet. */
export const toLookUp = (s: Session) => (s.stage !== 'asking' ? [] : clientRoles(s).filter((role, i) => {
  const p = s.facts.signers[role]
  return p && s.looked?.[role] !== p.name && !live(s).find(x => x.id === `contact${i + 1}`)!.done(s)
}))

/** Email and cell can come together or one at a time. */
const contact = (i: number, phone: boolean): Step => {
  const who = (s: Session) => s.facts.signers[clientRoles(s)[i]!]
  return {
    id: `contact${i + 1}`, label: `Contact ${i + 1}`, when: s => !!who(s), done: s => !!who(s)?.email && (!phone || !!who(s)?.phone),
    ask: s => {
      const p = who(s)!, same = s.choices?.[clientRoles(s)[i]!]
      if (same) return `SureSend has ${same.length} contacts named ${p.name}. Which one?\n${same.map((c, n) => `${n + 1} ${[c.email, c.phone].filter(Boolean).join(', ')}`).join('\n')}\nOr send the right email and cell.`
      return !p.email && phone && !p.phone ? `Email and cell for ${p.name}?` : !p.email ? `Email for ${p.name}?` : `Cell number for ${p.name}?`
    },
    take: (t, s) => {
      const role = clientRoles(s)[i]!, same = s.choices?.[role]
      if (same && /^\d{1,2}$/.test(t.trim())) {
        const chosen = same[Number(t.trim()) - 1]
        if (!chosen) return `Reply with a number from 1 to ${same.length}, or send the right email and cell.`
        delete s.choices![role]
        fillFromCrm(s, role, chosen)
        return undefined
      }
      const p = who(s)!, email = /[^\s@,;<>]+@[^\s@,;<>]+\.[A-Za-z]{2,}/.exec(t)?.[0]
      const digits = t.replace(email ?? '', '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
      if (!email && !p.email && /\bno\b.*\bemail\b|\bnone\b|^no$|doesn'?t have/i.test(t)) return `${p.name} needs their own email to sign in DocuSign. Without one they have to sign on paper, so I can't draft this packet. Send an email, or START OVER.`
      if (email) {
        const taken = Object.values(s.facts.signers).find(x => x && x !== p && x.email?.toLowerCase() === email.toLowerCase())
        if (taken) return `${taken.name} is already using that email. Each person needs their own.`
        p.email = email
      }
      if (digits.length === 10) p.phone = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
      else if (digits.length && phone && !p.phone) return `That phone number is not 10 digits. Cell number for ${p.name}?`
      if (!email && digits.length !== 10) return `I did not find an email or phone number in that. ${contact(i, phone).ask(s)}`
      delete s.choices?.[role]
      s.fromCrm = s.fromCrm?.filter(x => x !== role)
      return undefined
    },
    clear: s => { delete who(s)?.email; delete who(s)?.phone },
    show: s => [who(s)?.email, who(s)?.phone].filter(Boolean).join(', ') + (s.fromCrm?.includes(clientRoles(s)[i]!) ? ' (from SureSend)' : ''),
  }
}

function setTerm(t: string, s: Session): string | undefined {
  const months = /^(\d+)\s*(months?|mos?|mths?)?$/i.exec(wordsToDigits(t.trim()))
  if (months) {
    const n = Number(months[1])
    if (n < 1 || n > 24) return 'Send a term from 1 to 24 months.'
    s.facts.intake.termMonths = n
    return undefined
  }
  if (s.facts.packet === 'listing') return 'Send the number of months, like 6.'
  const end = readDate(t.replace(/^(until|through|to)\s+/i, ''), s.today)
  if (!end || end <= s.today) return 'Send the number of months, like 6, or an end date.'
  s.facts.intake.endDate = end
  return undefined
}
const term: Step = {
  id: 'term', label: 'Term', done: s => has('termMonths')(s) || has('endDate')(s), take: setTerm, clear: drop('termMonths', 'endDate'),
  ask: s => (s.facts.packet === 'listing' ? 'How many months is the listing?' : 'How long is the agreement? Months or an end date.'),
  show: s => {
    if (s.facts.intake.endDate) return `ends ${pretty(s.facts.intake.endDate)}`
    const n = Number(s.facts.intake.termMonths), from = parseDate(s.facts.intake[s.facts.packet === 'listing' ? 'mlsDate' : 'startDate'])
    return `${n} month${n === 1 ? '' : 's'}${from ? `, ends ${showDate(addMonths(from, n))}` : ''}`
  },
}

const FEES = [['bonus', 'seller-paid bonus'], ['retainer', 'retainer'], ['adminFee', 'admin fee']] as const
/** One question settles three yes-or-no answers, so nothing is ever assumed. */
const fees: Step = {
  id: 'fees', label: 'Extra fees', done: s => FEES.every(([k]) => has(k)(s)),
  ask: s => (FEES.some(([k]) => has(k)(s))
    ? `Any other extra fees? Reply NONE, or list any that apply: ${FEES.filter(([k]) => !has(k)(s)).map(([k]) => ({ bonus: 'BONUS (paid by seller)', retainer: 'RETAINER', adminFee: 'ADMIN' })[k]).join(', ')}.`
    : 'Any extra fees? Reply NONE, or list any that apply: BONUS (paid by seller), RETAINER, ADMIN.'),
  take: (t, s) => {
    const on = [/\bbonus\b/i, /\bretainer\b/i, /\badmin/i].map(r => r.test(t))
    if (/\b(no|not|without|except)\b/i.test(t) && on.some(Boolean)) return 'List only the fees that apply, or reply NONE.'
    if (!on.some(Boolean) && !isNo(t)) return 'Reply NONE, or list any that apply: BONUS, RETAINER, ADMIN.'
    FEES.forEach(([k], i) => { if (on[i]) s.facts.intake[k] = 'yes'; else s.facts.intake[k] ??= 'no' })
    return undefined
  },
  clear: drop('bonus', 'bonusPct', 'bonusAmount', 'retainer', 'retainerAmount', 'retainerCredited', 'adminFee', 'adminFeeAmount', 'adminFeeDue', 'adminFeeDays', 'adminFeeTreatment'),
  show: s => FEES.filter(([k]) => s.facts.intake[k] === 'yes').map(([, n]) => n).join(', ') || 'none',
}
const on = (key: string, value = 'yes') => (s: Session) => s.facts.intake[key] === value
const bonus: Step = {
  id: 'bonusAmount', label: 'Bonus', when: on('bonus'), done: s => has('bonusPct')(s) || has('bonusAmount')(s), clear: drop('bonusPct', 'bonusAmount'),
  ask: () => 'How much is the seller-paid bonus? Send it like $1000 or 1%.',
  take: (t, s) => {
    const pct = /%|percent/i.test(t) ? readPercent(t) : undefined, usd = pct === undefined && /\$|dollar|\d{3}/i.test(t) ? readMoney(t) : undefined
    if (pct !== undefined && pct > 0 && pct <= 15) s.facts.intake.bonusPct = pct
    else if (usd !== undefined) s.facts.intake.bonusAmount = usd
    else return 'Send the bonus like $1000 or 1%.'
    return undefined
  },
  show: s => (s.facts.intake.bonusPct !== undefined ? `${s.facts.intake.bonusPct}%` : `$${Number(s.facts.intake.bonusAmount).toLocaleString('en-US')}`),
}

/** The first part of the address still missing. */
const gap = (s: Session) => { const p = s.facts.property; return !p ? 'address' : !p.city ? 'city' : !p.zip ? 'zip' : !p.county ? 'county' : undefined }
const OUT_OF_STATE = 'I only write South Carolina contracts. Refer that one to an agent licensed in that state, or send a South Carolina address.'
const titleCase = (t: string) => t.trim().replace(/\b[a-z]/g, x => x.toUpperCase())
/** What the agent types is treated as confirmed only because the summary reads it back for a YES. */
const address: Step = {
  id: 'address', label: 'Property', done: s => !gap(s), clear: s => { delete s.facts.property },
  ask: s => ({ address: 'What is the property address?', city: 'What city is it in?', zip: 'What is the ZIP code?', county: 'What county is it in?' })[gap(s) ?? 'address'],
  take: (t, s) => {
    const p = s.facts.property, need = gap(s), zipOnly = /^\D*(\d{5})$/.exec(t.trim())?.[1]
    if (p && need === 'zip') {
      if (!zipOnly) return 'Send the 5-digit ZIP code, like 29585.'
      if (!zipOnly.startsWith('29')) return OUT_OF_STATE
      p.zip = zipOnly
      return undefined
    }
    if (p && need) {
      const v = t.trim().replace(need === 'county' ? /\s+county$/i : /,?\s+(SC|South Carolina)$/i, '')
      if (!/^[A-Za-z][A-Za-z .'-]{1,39}$/.test(v)) return `Send the ${need} name, like ${need === 'county' ? 'Georgetown' : 'Pawleys Island'}.`
      p[need as 'city' | 'county'] = titleCase(v)
      return undefined
    }
    const zip = /\b(\d{5})(?:-\d{4})?\s*$/.exec(t.trim())?.[1]
    const parts = t.trim().replace(/[,\s]*\b\d{5}(-\d{4})?\s*$/, '').split(/\s*,\s*/).filter(Boolean)
    let state = ''
    const tail = /^(.*?)\s*\b(SC|South Carolina|NC|North Carolina|GA|Georgia)$/i.exec(parts.at(-1) ?? '')
    if (tail) { state = tail[2]!; if (tail[1]) parts[parts.length - 1] = tail[1]; else parts.pop() }
    if ((state && !/^(SC|South Carolina)$/i.test(state)) || (zip && !zip.startsWith('29'))) return OUT_OF_STATE
    const isUnit = /^(unit|apt\.?|suite|lot|#)\s*/i
    const unit = parts.length > 2 || (parts[1] && isUnit.test(parts[1])) ? parts[1]!.replace(isUnit, '') : undefined
    const city = parts.length > 2 ? parts[2]! : unit ? '' : parts[1] ?? ''
    // With a state or ZIP but no comma, the city is probably stuck to the street.
    if (!/^\d+\S*\s+\S/.test(parts[0] ?? '') || parts.length > 3 || (!city && !unit && (zip || state))) return 'Send it with commas, like: 100 Main St, Unit 4B, Pawleys Island 29585'
    s.facts.property = { street: parts[0]!, ...(unit && { unit }), city: titleCase(city), zip: zip ?? '', county: '', state: 'SC', confirmed: ['address'] }
    return undefined
  },
  show: s => { const p = s.facts.property!; return `${p.street}${p.unit ? `, Unit ${p.unit}` : ''}${p.city && `, ${p.city}`}, SC${p.zip && ` ${p.zip}`}${p.county && `, ${p.county} County`}${p.taxMap ? `, tax map ${p.taxMap}` : ''}` },
}
/** SAME means the owner gets mail at the property. */
const ownerAddress: Step = {
  id: 'ownerAddress', label: "Owner's mailing address", done: s => has('ownerAddress')(s) || s.settled.includes('ownerAddress'),
  ask: () => "What is the owner's mailing address? Reply SAME if it is the property, or SKIP to leave it blank.",
  take: (t, s) => {
    const v = t.trim().replace(/\s+/g, ' ')
    if (/^skip[.!]?$/i.test(v)) { s.settled.push('ownerAddress'); return undefined }
    if (/^(the )?same( as (the )?(property|listing)( address)?| address)?[.!]?$/i.test(v)) { s.facts.intake.ownerAddress = 'same'; return undefined }
    if (!/\d/.test(v) || !/[a-z]{3}/i.test(v) || v.length < 10) return 'Send the full mailing address, or reply SAME or SKIP.'
    if (v.length > 100) return 'That will not fit on the line. Keep it under 100 characters.'
    // Spelled out so it is never mistaken for New Construction.
    s.facts.intake.ownerAddress = v.replace(/\bNC\b/g, 'North Carolina')
    return undefined
  },
  clear: s => { drop('ownerAddress')(s); s.settled = s.settled.filter(x => x !== 'ownerAddress') },
  show: s => (s.facts.intake.ownerAddress === 'same' ? 'same as the property' : String(s.facts.intake.ownerAddress ?? 'left blank')),
}
/** The form adds this fee to the listing fee, so the summary shows the total too. */
const unrepresented: Step = {
  ...percent('unrepresentedBuyerPct', 'Unrepresented buyer fee', 'Unrepresented buyer fee? Percentage if the buyer has no agent. The form adds it to the listing fee, so 0 means no added fee.'),
  show: s => {
    const fee = Number(s.facts.intake.unrepresentedBuyerPct), listing = s.facts.intake.brokerFeePct
    return `${fee}%${listing === undefined ? '' : ` (${Number((fee + Number(listing)).toFixed(3))}% total with the listing fee)`}`
  },
}
const yearBuilt: Step = {
  id: 'yearBuilt', label: 'Year built', done: s => !!s.facts.property?.yearBuilt, ask: () => 'What year was it built?',
  clear: s => { delete s.facts.property!.yearBuilt; s.facts.property!.confirmed = s.facts.property!.confirmed.filter(x => x !== 'yearBuilt') },
  take: (t, s) => {
    const y = /^\d{4}$/.test(t.trim()) ? Number(t.trim()) : 0
    if (y < 1700 || y > Number(s.today.slice(0, 4)) + 2) return 'I need the actual year, like 1985. It decides whether lead paint forms are required.'
    s.facts.property!.yearBuilt = y
    s.facts.property!.confirmed = [...new Set([...s.facts.property!.confirmed, 'yearBuilt' as const])]
    return undefined
  },
  show: s => `${s.facts.property!.yearBuilt}${s.facts.property!.yearBuilt! < 1978 ? ' (lead paint form added)' : ''}`,
}
const readPrice = (t: string) => { const n = readMoney(t); return n && n >= 10_000 ? n : undefined }
const listPrice = valueStep('listPrice', 'List price', 'List price?', v => `$${Number(v).toLocaleString('en-US')}`, readPrice, 'Send the full price, like 450000 or 450k.')

// Buyer offers.
const LOAN = ['loanContingent', 'loanTerm', 'loanTermOther', 'loanMaxPct', 'loanApplyBy', 'loanApprovalBy', 'lender', 'loanType']
const usesLoan = (s: Session) => ['financed', 'both'].includes(String(s.facts.intake.paymentType))
const usesCash = (s: Session) => ['cash', 'both'].includes(String(s.facts.intake.paymentType))
const readZero = (t: string) => { const n = /^\$?\s*0(\.00?)?( dollars)?$/i.test(t.trim()) ? 0 : readMoney(t); return n?.toLocaleString('en-US', { maximumFractionDigits: 2 }) }
/** Zero is a real answer here, so it is written on the form. */
const amount = (key: string, label: string, ask: string, when?: Step['when']) => valueStep(key, label, ask, v => `$${v}`, readZero, 'Send a dollar amount, like 500.', when)
const paid = pick('paymentType', 'Payment', 'How are they paying?', [['cash', 'Cash'], ['financed', 'Financed'], ['both', 'Financed and cash']])
const payment: Step = {
  ...paid,
  take: (t, s) => {
    const problem = paid.take(t, s)
    if (!problem && !usesLoan(s)) { drop(...LOAN)(s); s.facts.intake.loanContingent = 'no' }
    if (!problem && !usesCash(s)) drop('proofOfFunds', 'proofOfFundsDate')(s)
    return problem
  },
  clear: s => { if (!usesLoan(s)) drop('loanContingent')(s); drop('paymentType')(s) },
  show: s => `${paid.show(s)}${s.facts.intake.paymentType === 'cash' ? ', not contingent on financing' : ''}`,
}
const proofOfFunds: Step = {
  id: 'proofOfFunds', label: 'Proof of funds', when: usesCash, done: has('proofOfFunds'), clear: drop('proofOfFunds', 'proofOfFundsDate'),
  ask: () => 'Proof of funds: reply ATTACHED, or the date it will be delivered.',
  take: (t, s) => {
    const attached = /^(it'?s |is )?attached[.!]?$/i.test(t.trim()), d = attached ? undefined : readDate(t, s.today)
    if (!attached && !(d && d >= s.today)) return 'Reply ATTACHED, or a date that is today or later, like 1/4.'
    drop('proofOfFundsDate')(s)
    s.facts.intake.proofOfFunds = attached ? 'attached' : 'date'
    if (d) s.facts.intake.proofOfFundsDate = d
    return undefined
  },
  show: s => (s.facts.intake.proofOfFunds === 'attached' ? 'attached' : `by ${pretty(s.facts.intake.proofOfFundsDate)}`),
}
const loanTerm: Step = {
  id: 'loanTerm', label: 'Loan length', when: usesLoan, done: has('loanTerm'), clear: drop('loanTerm', 'loanTermOther'),
  ask: () => 'How long is the loan? 30 years, 15 years, or something else.',
  take: (t, s) => {
    const years = /^(\d{1,2})[ -]*(years?|yrs?)?( fixed)?[.!]?$/i.exec(t.trim())?.[1]
    if (!years && !/\bARM\b/i.test(t)) return 'Send the number of years, like 30.'
    if (t.trim().length > 20) return 'That will not fit on the line. Keep it under 20 characters.'
    drop('loanTermOther')(s)
    s.facts.intake.loanTerm = years === '30' || years === '15' ? years : 'other'
    if (s.facts.intake.loanTerm === 'other') s.facts.intake.loanTermOther = years ? `${years} year` : t.trim()
    return undefined
  },
  show: s => String(s.facts.intake.loanTermOther ?? `${s.facts.intake.loanTerm} year`),
}
const readLoanPct = (t: string) => { const n = readPercent(t); return n !== undefined && n >= 1 && n <= 105 ? String(n) : undefined }
const paidCosts = (s: Session) => Number(String(s.facts.intake.sellerPaidCosts ?? 0).replace(/,/g, ''))
const paidStep = maybe(amount('sellerPaidCosts', "Seller pays toward buyer's costs", "How much is the seller paying toward the buyer's closing costs?"), 'brokerCreditOption', 'brokerCredit')
/** A new amount reopens the Option A or B choice, which depends on it. */
const sellerPaid: Step = { ...paidStep, clear: s => { paidStep.clear(s); drop('brokerCreditOption', 'brokerCredit')(s) } }
/** Option A or Option B on page 3 of the contract. The buyers initial the one chosen. */
const brokerCredit: Step = {
  id: 'brokerCredit', label: 'Part of that for your fee', when: s => paidCosts(s) > 0, done: has('brokerCreditOption'), clear: drop('brokerCreditOption', 'brokerCredit'),
  ask: s => `How much of the seller's $${s.facts.intake.sellerPaidCosts} can go toward your fee? Send the most it can be (Option A), or NONE (Option B).`,
  take: (t, s) => {
    const said = t.trim().replace(/[.!]$/, '')
    const n = /^((option )?b|none)$/i.test(said) || isNo(t) ? 0 : /^all( of it)?$/i.test(said) ? paidCosts(s) : readMoney(said.replace(/^option a[:,]? */i, ''))
    if (n === undefined) return 'Send a dollar amount, or NONE.'
    if (n > paidCosts(s)) return `That is more than the $${s.facts.intake.sellerPaidCosts} the seller is paying. Send that much or less, or NONE.`
    drop('brokerCredit')(s)
    s.facts.intake.brokerCreditOption = n ? 'A' : 'B'
    if (n) s.facts.intake.brokerCredit = n.toLocaleString('en-US')
    return undefined
  },
  show: s => (s.facts.intake.brokerCreditOption === 'A' ? `up to $${s.facts.intake.brokerCredit} (Option A)` : 'none (Option B)'),
}
const person = (key: string, label: string, ask: string): Step => ({
  ...line(key, label, ask, 50),
  take: (t, s) => {
    const n = readNames(t)
    if (n.length !== 1 || nameProblem(n)) return 'I need one first and last name.'
    s.facts.intake[key] = n[0]!
    return undefined
  },
})
/** Extra contact details for the notice page. Never asked for on their own after a full message. */
const listingContact: Step = {
  id: 'listingContact', label: "Listing agent's contact", done: s => has('listingAgentEmail')(s) || has('listingAgentPhone')(s), clear: drop('listingAgentEmail', 'listingAgentPhone'),
  ask: () => "Listing agent's email and phone?",
  take: (t, s) => {
    const email = /[^\s@,;<>]+@[^\s@,;<>]+\.[A-Za-z]{2,}/.exec(t)?.[0], digits = t.replace(email ?? '', '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
    if (digits.length ? digits.length !== 10 : !email) return 'Send an email, a 10-digit phone number, or both.'
    if (email) s.facts.intake.listingAgentEmail = email
    if (digits) s.facts.intake.listingAgentPhone = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
    return undefined
  },
  show: s => [s.facts.intake.listingAgentEmail, s.facts.intake.listingAgentPhone].filter(Boolean).join(', '),
}
const EXPIRES = ['offerExpiresDate', 'offerExpiresTime', 'offerExpiresHalf']
/** The form has separate blanks for the date and time and a box for AM or PM. */
const offerExpires: Step = {
  id: 'offerExpires', label: 'Offer expires', done: s => EXPIRES.every(k => has(k)(s)), clear: drop(...EXPIRES),
  ask: () => 'When does the offer expire? Date and time, like 1/6 at 5 PM.',
  take: (t, s) => {
    const text = t.trim().replace(/\b(12 ?)?noon\b/i, '12:00 PM').replace(/\b(12 ?)?midnight\b/i, '11:59 PM')
    const time = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b\.?/i.exec(text), hour = Number(time?.[1]), minute = time?.[2] ?? '00'
    const d = readDate(text.replace(time?.[0] ?? '', ' ').replace(/\b(at|by|on|before)\b|[,.]/gi, ' ').replace(/\s+/g, ' '), s.today)
    if (!time || hour < 1 || hour > 12 || Number(minute) > 59) return 'Send the date and the time with AM or PM, like 1/6 at 5 PM.'
    if (!d || d < s.today) return 'Send a date that is today or later, with the time, like 1/6 at 5 PM.'
    Object.assign(s.facts.intake, { offerExpiresDate: d, offerExpiresTime: `${hour}:${minute}`, offerExpiresHalf: `${time[3]!.toUpperCase()}M` })
    return undefined
  },
  show: s => `${pretty(s.facts.intake.offerExpiresDate)} at ${s.facts.intake.offerExpiresTime} ${s.facts.intake.offerExpiresHalf}`,
}
/** Already answered with the buyers' names, so it is only asked when the agent picks it from the summary. */
const deedNames: Step = {
  id: 'deedNames', label: 'Deed in the name of', done: s => has('deedNames')(s) || s.asking !== 'deedNames', clear: drop('deedNames'),
  ask: () => 'What names go on the deed? Reply SAME for the buyers.',
  take: (t, s) => {
    if (/^(the )?(same|buyers?)[.!]?$/i.test(t.trim())) { drop('deedNames')(s); s.asking = undefined; return undefined }
    return line('deedNames', '', '', 90).take(t, s)
  },
  show: s => String(s.facts.intake.deedNames ?? names('Buyers').show(s)),
}

const sellerNoticeLine = line('sellerNotice', "Seller's notice address", "What is the seller's address or email for notices?", 95)
/** Spelled out so it is never mistaken for New Construction. */
const sellerNotice: Step = { ...sellerNoticeLine, take: (t, s) => sellerNoticeLine.take(t.replace(/\bNC\b/g, 'North Carolina'), s) }
/** Section 11 of the contract. One side is ticked for all three duties; the question says so. */
const cl100: Step = {
  id: 'cl100', label: 'Termite report (CL-100)', done: has('cl100'), clear: drop('cl100', 'cl100By', 'cl100Days'),
  ask: () => 'Is the offer contingent on a termite report (CL-100)? Reply NOT CONTINGENT, BUYER or SELLER. BUYER or SELLER makes it contingent, and that side pays, picks the inspector and delivers the report.',
  take: (t, s) => {
    const said = t.trim().replace(/[.!]$/, '').toLowerCase(), by = /^(buyers?|sellers?)$/.exec(said)?.[1]?.replace(/s$/, '')
    if (!by && !/^(it'?s |is )?not contingent$/.test(said) && !isNo(said)) return 'Reply NOT CONTINGENT, BUYER or SELLER.'
    drop('cl100By', 'cl100Days')(s)
    s.facts.intake.cl100 = by ? 'yes' : 'no'
    if (by) s.facts.intake.cl100By = by
    return undefined
  },
  show: s => (s.facts.intake.cl100 === 'yes' ? `contingent; ${s.facts.intake.cl100By} pays, picks the inspector and delivers the report` : 'not contingent'),
}

const STEPS: Record<string, Step[]> = {
  'buyer-agency': [
    names('Buyers'), contact(0, true), contact(1, true),
    pick('propertyType', 'Property type', 'What are they buying?', ['Residential', 'Commercial', 'Industrial', 'Vacant Land', 'Other'].map(x => [x, x])),
    optional('priceRange', 'Price range', 'Price range?', 80), optional('generalLocation', 'Area', 'What area are they looking in?', 85),
    day('startDate', 'Signing date', 'What day will they sign? TODAY or a date.'), term,
    percent('buyerBrokerFeePct', 'Broker fee', 'What is your fee, as a percentage?'),
    yesNo('sellerMayPay', 'Ask seller to pay', 'Can you ask the seller to pay your fee?'),
    fees, bonus,
    money('retainerAmount', 'Retainer', 'How much is the retainer?', on('retainer')),
    yesNo('retainerCredited', 'Retainer credited', 'Is the retainer credited against your fee?', on('retainer')),
    money('adminFeeAmount', 'Admin fee', 'How much is the admin fee?', on('adminFee')),
    pick('adminFeeDue', 'Admin fee due', 'When is the admin fee due?', [['closing', 'At closing'], ['days', 'Within a set number of days']], on('adminFee')),
    valueStep('adminFeeDays', 'Admin fee days', 'How many days after signing?', v => `${v} days`, readWhole, 'Send a number of days, like 10.', on('adminFeeDue', 'days')),
    pick('adminFeeTreatment', 'Admin fee type', 'How does the admin fee work with your fee?', [['credited', 'Credited against it'], ['not credited', 'On top of it']], on('adminFee')),
    valueStep('protectionDays', 'Protection period', 'Protection period, in days?', v => `${v} days`, readWhole, 'Send a number of days, like 90.'),
    optional('extraTerm1', 'Contingencies', 'Any contingencies to write in?', 85),
  ],
  listing: [
    names('Sellers'), contact(0, true), contact(1, true), address, ownerAddress, yearBuilt, listPrice,
    day('startDate', 'Start date', 'What day does the listing agreement start? TODAY or a date.'),
    day('mlsDate', 'MLS date', 'What day does it go live in the MLS?'), term,
    percent('brokerFeePct', 'Listing fee', 'Listing fee, as a percentage?'),
    percent('buyerBrokerPct', "Buyer's broker fee", "Percentage to the buyer's broker?"),
    unrepresented,
    optional('extraTerm1', 'Other terms', 'Any other terms to write in?', 85),
  ],
  'buyer-offer': [
    names('Buyers'), contact(0, true), contact(1, true), address, yearBuilt,
    valueStep('price', 'Offer price', 'Offer price?', v => `$${Number(v).toLocaleString('en-US')}`, readPrice, 'Send the full price, like 450000 or 450k.'),
    payment, maybe(proofOfFunds),
    yesNo('loanContingent', 'Contingent on financing', 'Is the offer contingent on financing?', usesLoan),
    pick('loanType', 'Loan type', 'What kind of loan?', [['conventional', 'Conventional'], ['fha', 'FHA'], ['va', 'VA'], ['seller', 'Seller financing'], ['other', 'Other']], usesLoan),
    loanTerm,
    maybe(valueStep('loanMaxPct', 'Largest loan', 'Largest loan, as a percentage of the price?', v => `${v}% of the price`, readLoanPct, 'Send a percentage, like 80.', usesLoan)),
    maybe(day('loanApplyBy', 'Apply for loan by', 'What date will they apply for the loan by?', usesLoan)),
    maybe(day('loanApprovalBy', 'Loan approval letter by', 'What date is the loan approval letter due?', usesLoan)),
    optional('lender', 'Lender', 'Who is the lender?', 38, usesLoan),
    yesNo('appraisalContingent', 'Appraisal contingency', 'Is the offer contingent on the appraised value?'),
    yesNo('saleContingent', 'Home sale contingency', "Is the offer contingent on selling the buyer's own property?"),
    day('closingDate', 'Closing date', 'What is the closing date?'), offerExpires,
    maybe(money('earnestMoney', 'Earnest money', 'How much earnest money?'), 'earnestDate', 'escrowAgent'),
    maybe(deadline('earnestDate', 'Earnest money due', 'When is the earnest money due?', has('earnestMoney'))),
    optional('escrowAgent', 'Earnest money held by', 'Who holds the earnest money?', 50, has('earnestMoney')),
    maybe(deadline('dueDiligenceDeadline', 'Due diligence deadline', 'When does due diligence end?'), 'terminationFee'),
    maybe(amount('terminationFee', 'Termination fee', 'Termination fee if they back out during due diligence?', has('dueDiligenceDeadline'))),
    sellerPaid, brokerCredit,
    optional('closingAttorney', 'Closing attorney', 'Who is the closing attorney?', 55),
    person('listingAgentName', 'Listing agent', 'Who is the listing agent?'), line('listingBrokerage', 'Listing brokerage', 'What brokerage is the listing agent with?', 52), maybe(listingContact),
    optional('sellerNames', 'Sellers', 'Who are the sellers?', 85), deedNames,
    extra(line('personalProperty', 'Personal property', 'What personal property is included? It prints as you type it, like: None. Property sold as-is.', 85)),
    extra(sellerNotice), extra(cl100),
    maybe(valueStep('cl100Days', 'CL-100 due', 'How many days before closing is the CL-100 due?', v => `${v} days before closing`, t => { const n = readWhole(t); return n !== undefined && n <= 30 ? n : undefined }, 'Send a number of days from 0 to 30.', on('cl100'))),
    extra(amount('escrowDisputeFee', 'Escrow dispute fee', 'What fee does the escrow agent get before taking an earnest money dispute to court?')),
    { ...term, label: 'Buyer agency term', ask: () => 'How long is the buyer agency agreement? Months or an end date.' },
    percent('buyerBrokerFeePct', 'Your fee', 'What is your fee on the buyer agency agreement, as a percentage?'),
    yesNo('sellerMayPay', 'Ask seller to pay your fee', 'Can you ask the seller to pay your fee?'),
    valueStep('protectionDays', 'Buyer agency protection period', 'Buyer agency protection period, in days?', v => `${v} days`, readWhole, 'Send a number of days, like 90.'),
  ],
}

const live = (s: Session) => STEPS[s.facts.packet]!.filter(x => !x.when || x.when(s))
const nextStep = (s: Session) => live(s).find(x => x.id === s.asking && !x.done(s)) ?? live(s).find(x => !x.done(s) && !s.later?.includes(x.id)) ?? live(s).find(x => !x.done(s))

export function newSession(agent: Signer, today: string): Session {
  return { stage: 'start', agent, today, facts: { packet: '', signers: {}, intake: {} }, settled: [] }
}

function readPacket(text: string): string | undefined {
  if (/\boffer\b/i.test(text)) return 'buyer-offer'
  if (/\bbuyer'?s? agency\b/i.test(text)) return 'buyer-agency'
  if (/\b(purchase|310)\b/i.test(text)) return 'buyer-offer'
  if (/\b(listing|list)\b/i.test(text)) return 'listing'
  if (/\bbuyer'?s?\b.*\b(agency|agreement|packet|rep|representation)\b|\bagency\b/i.test(text)) return 'buyer-agency'
  return undefined
}

function begin(s: Session, packet: string) {
  s.facts.packet = packet
  // The buyer agency form inside an offer is dated the day the offer is written.
  if (packet === 'buyer-offer') s.facts.intake.startDate = s.today
  s.facts.signers[getPacketDefinition(packet).roles.find(r => r.kind === 'agent')!.key] = { ...s.agent }
}

/** Picks up whatever the first message already says, such as names and the term. Unclear parts are asked for. */
function open(s: Session, text: string) {
  const months = /\b(\d+|[a-z]+)[ -]*(?:months?|mos?)\b/i.exec(text)
  if (months && s.facts.packet !== 'buyer-offer') setTerm(months[1]!, s)
  const who = /\bfor\s+([^,\d]+(?:,\s*(?:and\s+)?[^,\d]+)*)/i.exec(text)?.[1]?.replace(/,?\s+(?:for|at|in|on|starting|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[ -]months?)\b.*$/i, '').replace(/[,\s]+$/, '')
  if (who) { const n = readNames(who); if (!nameProblem(n)) setNames(s, n) }
}

export const APPROVE = 'Reply YES to create the draft, or tell me what to change.'
/** Whether the deal is complete with nothing left to fix. */
export const ready = (s: Session, tenant: Tenant) => s.stage === 'review' && !buildPlan(s.facts, tenant, s.today).findings.some(f => f.severity === 'stop')

function review(s: Session, tenant: Tenant): string {
  s.stage = 'review'
  const plan = buildPlan(s.facts, tenant, s.today)
  const stops = plan.findings.filter(f => f.severity === 'stop').map(f => f.message)
  const lines = live(s).map((x, i) => `${i + 1}. ${x.label}: ${x.show(s)}`)
  const long = plan.findings.filter(f => f.rule === 'too-long').map(f => f.message)
  const head = plan.packets.map(p => p.name).join(' + ')
  const notes = s.notes?.length ? [`Not in this draft: ${s.notes.join('; ')}`] : []
  return [`${head}`, ...lines, ...notes, ...long,
    stops.length ? `Fix before drafting:\n${stops.join('\n')}\nReply with the number to change.` : APPROVE].join('\n')
}

export interface Reply { message: string; /** Problems to repeat if the question below them is rewritten. */ head?: string[]; /** Set once, when the agent approves. */ approved?: Plan }

/** Handles one incoming message. Changes the session and returns what to say back. */
export function reply(s: Session, incoming: string, tenant: Tenant): Reply {
  const text = incoming.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').trim()
  if (/^(start over|restart|new)$/i.test(text) || s.stage === 'approved') {
    const again = s.stage === 'approved' && !/^(start over|restart|new)$/i.test(text)
    Object.assign(s, newSession(s.agent, s.today), { asking: undefined, notes: undefined, looked: undefined, choices: undefined, fromCrm: undefined, later: undefined, talk: undefined, found: undefined, searched: undefined })
    if (!again || !readPacket(text)) return { message: OPENING }
  }
  if (s.stage === 'start') {
    const packet = readPacket(text)
    if (!packet) return { message: /^(hi|hello|hey|)[.!]?$/i.test(text) ? OPENING : `${OPENING} ${CHOICES}` }
    begin(s, packet)
    open(s, text)
    s.stage = 'asking'
    return { message: nextStep(s)!.ask(s) }
  }
  if (s.stage === 'review') {
    if (isYes(text)) {
      const plan = buildPlan(s.facts, tenant, s.today)
      if (plan.findings.some(f => f.severity === 'stop')) return { message: review(s, tenant) }
      s.stage = 'approved'
      return { message: 'Creating the draft.', approved: plan }
    }
    const step = /^\d+$/.test(text) ? live(s)[Number(text) - 1] : undefined
    if (!step) return { message: 'Reply YES to create the draft, the number of the line to change, or START OVER.' }
    step.clear(s)
    s.asking = step.id
    s.stage = 'asking'
    return { message: step.ask(s) }
  }
  const step = nextStep(s)!
  const problem = step.take(text, s)
  if (problem) return { message: problem }
  if (step.done(s)) s.asking = undefined
  const next = nextStep(s)
  return { message: next ? next.ask(s) : review(s, tenant) }
}

/** What the model made of a message. Every answer must carry the words it came from. */
export interface Reading {
  packet: string | null; answers: { id: string; answer: string; quote: string }[]; leftover: string[]
  /** The assistant's own words back to the agent. Never treated as a fact. */
  reply?: string
  later?: string[]; lookup?: boolean
}

/** Left blank without asking once the agent has sent a full message. */
const OPTIONAL = ['priceRange', 'generalLocation', 'extraTerm1', 'lender', 'listingContact']
/** Free wording, where a remark could be mistaken for the answer. */
const WORDED = ['names', 'fees', 'sellerNames', 'closingAttorney', 'escrowAgent', 'listingAgentName', 'listingBrokerage', 'deedNames', 'personalProperty', 'sellerNotice', ...OPTIONAL]
const plain = (t: string) => t.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\s+/g, ' ').trim()
export const stepIds = (packet: string) => STEPS[packet]!.map(x => x.id)
export const currentQuestion = (s: Session) => (s.stage === 'asking' ? nextStep(s)?.ask(s) : undefined)
/** Questions whose answers have a fixed shape, so a short reply can be read without the model. */
export const isPlainStep = (s: Session) => { const x = s.stage === 'asking' ? nextStep(s) : undefined; return !!x && !WORDED.includes(x.id) && !(x.id === 'address' && gap(s) !== 'zip') }
export const recorded = (s: Session) => (s.facts.packet ? live(s).filter(x => x.done(s) || (x.id === 'address' && s.facts.property)).map(x => `${x.id}: ${x.show(s)}`) : [])
export const missing = (s: Session) => (s.facts.packet ? live(s).filter(x => !x.done(s)).map(x => `${x.id}: ${x.ask(s).split('\n')[0]}`) : [])

/**
 * Puts a reading through the same checks as typed answers. It can never approve.
 * Returns how many facts it used and any problems to tell the agent about.
 */
export function applyReading(s: Session, incoming: string, reading: Reading): { used: number; head: string[] } {
  const now = plain(incoming), before = (s.talk ?? []).filter(x => x.who === 'agent').map(x => plain(x.text)), problems: string[] = []
  const answers = new Map<string, string>(), fresh = new Set<string>()
  for (const a of reading.answers) {
    const q = plain(a.quote)
    if (!a.answer.trim() || !q || !(now.includes(q) || before.some(t => t.includes(q)))) continue
    answers.set(a.id, a.answer.trim())
    if (now.includes(q)) fresh.add(a.id); else fresh.delete(a.id)
  }
  let used = 0
  if (s.stage === 'start') {
    if (!reading.packet) return { used, head: [] }
    begin(s, reading.packet)
    s.stage = 'asking'
    used++
  }
  // Something said earlier can fill a blank, but only the newest message can change what is already recorded.
  const usable = (id: string, done: boolean) => answers.has(id) && (fresh.has(id) || !done)
  const attempt = (label: string, change: () => string | undefined) => {
    const facts = structuredClone(s.facts), settled = [...s.settled]
    const problem = change()
    if (problem) { s.facts = facts; s.settled = settled; problems.push(`${label}: ${problem}`) } else used++
  }
  for (const step of STEPS[s.facts.packet]!) {
    if (step.id === 'fees') {
      for (const [k] of FEES) {
        const a = answers.get(k)
        if (a === undefined || !usable(k, has(k)(s)) || !(isYes(a) || isNo(a))) continue
        if (isNo(a)) for (const key of Object.keys(s.facts.intake)) if (key.startsWith(k)) delete s.facts.intake[key]
        s.facts.intake[k] = isYes(a) ? 'yes' : 'no'
        used++
      }
    }
    if ((!step.when || step.when(s)) && usable(step.id, step.id === 'address' ? !!s.facts.property : step.done(s))) attempt(step.label, () => {
      // Names and contacts can be corrected in part, so they are not wiped first.
      if (step.id !== 'names' && !step.id.startsWith('contact')) step.clear(s)
      return step.take(answers.get(step.id)!, s)
    })
    if (step.id === 'address' && s.facts.property) for (const k of ['city', 'zip', 'county', 'taxMap'] as const) {
      const p = s.facts.property
      if (!usable(k, !!p[k])) continue
      attempt({ city: 'City', zip: 'ZIP', county: 'County', taxMap: 'Tax map' }[k], () => setPropertyPart(s, k, answers.get(k)!))
    }
  }
  s.later = [...new Set([...(s.later ?? []), ...(reading.later ?? []).filter(id => live(s).some(x => x.id === id && !x.done(s)))])]
  const notes = reading.leftover.map(x => x.trim().replace(/\s+/g, ' ')).filter(Boolean)
  if (notes.length) s.notes = [...new Set([...(s.notes ?? []), ...notes])]
  // Optional lines nobody mentioned stay blank; the summary shows them.
  if (used) for (const x of live(s)) if (OPTIONAL.includes(x.id) && !x.done(s) && !problems.some(p => p.startsWith(`${x.label}:`))) s.settled.push(x.id)
  if (s.asking && live(s).find(x => x.id === s.asking)?.done(s)) s.asking = undefined
  return { used, head: [...problems, ...(notes.length ? [`No place on these forms for: ${notes.join('; ')}`] : [])] }
}

function setPropertyPart(s: Session, key: 'city' | 'zip' | 'county' | 'taxMap', value: string): string | undefined {
  const p = s.facts.property!
  if (key === 'taxMap') {
    if (!/^[\w][\w .-]{3,29}$/.test(value)) return 'That does not look like a tax map number.'
    p.taxMap = value
    p.confirmed = [...new Set([...p.confirmed, 'taxMap' as const])]
    return undefined
  }
  if (key === 'zip' ? !/^\d{5}$/.test(value) : !/^[A-Za-z][A-Za-z .'-]{1,39}$/.test(value)) return `Send the ${key === 'zip' ? '5-digit ZIP code' : `${key} name`}.`
  if (key === 'zip' && !value.startsWith('29')) return OUT_OF_STATE
  p[key] = key === 'zip' ? value : titleCase(value.replace(/\s+county$/i, ''))
  return undefined
}

/** Records property details the agent just said are right. */
export function useFound(s: Session) {
  const f = s.found ?? {}, p = s.facts.property
  delete s.found
  if (!p) return
  for (const k of ['zip', 'county', 'taxMap'] as const) if (f[k] && !p[k]) setPropertyPart(s, k, f[k])
  if (f.yearBuilt && !p.yearBuilt) yearBuilt.take(f.yearBuilt, s)
}

/** The next question, or the summary when nothing is missing. The full list helps after a long message and is noise otherwise. */
export function whatsNext(s: Session, tenant: Tenant, list = true): string {
  const open = live(s).filter(x => !x.done(s))
  if (!open.length) return review(s, tenant)
  s.stage = 'asking'
  const first = nextStep(s)!.ask(s)
  if (open.length === 1 || !list) return first
  const need = open.map(x => {
    const i = Number(/^contact(\d)$/.exec(x.id)?.[1])
    if (i) { const role = clientRoles(s)[i - 1]!; return s.choices?.[role] ? `Which ${s.facts.signers[role]!.name}` : x.ask(s).replace(/\?$/, '') }
    const part = x.id === 'address' ? gap(s) : undefined
    return part && part !== 'address' ? { city: 'City', zip: 'ZIP code', county: 'County' }[part] : `${x.label}${x.optional ? ' (or skip)' : ''}`
  })
  return `Still need:\n${need.map(n => `- ${n}`).join('\n')}\nSend them all together, or one at a time.\nFirst: ${first}`
}
