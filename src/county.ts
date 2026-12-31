/** Looks up an address in a county's own published records. Reads location and parcel numbers only, never owner details. */
import type { LookUp } from './reader.ts'
import type { Property } from './types.ts'

/** Fetches a public web address and returns its JSON. */
export type Get = (url: string) => Promise<unknown>

const HORRY = 'https://www.horrycountysc.gov/gisweb/rest/services/Public/AddressPoints/MapServer/0/query'
const SHORT: Record<string, string> = {
  STREET: 'ST', ROAD: 'RD', AVENUE: 'AVE', DRIVE: 'DR', LANE: 'LN', COURT: 'CT', CIRCLE: 'CIR', BOULEVARD: 'BLVD', HIGHWAY: 'HWY', PLACE: 'PL', TRAIL: 'TRL', TERRACE: 'TER', PARKWAY: 'PKWY',
  NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', FIRST: '1ST', SECOND: '2ND', THIRD: '3RD', FOURTH: '4TH', FIFTH: '5TH', SIXTH: '6TH', SEVENTH: '7TH', EIGHTH: '8TH', NINTH: '9TH', TENTH: '10TH',
}
const clean = (t: unknown) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9 ]/g, '').trim()
const tokens = (t: unknown) => clean(t).split(/\s+/).map(w => SHORT[w] ?? w)
const same = (a: unknown, b: unknown) => tokens(a).join(' ') === tokens(b).join(' ')

export function horryUrl(p: Property): string | undefined {
  const [number, ...rest] = clean(p.street).split(/\s+/)
  // The street's own name finds the row whatever way "Street" or "North" is written.
  const name = tokens(rest.join(' ')).filter(w => !Object.values(SHORT).includes(w) || /^\d/.test(w)).sort((a, b) => b.length - a.length)[0]
  if (!number || !/^\d{1,6}$/.test(number) || !name) return undefined
  const spelled = Object.entries(SHORT).find(([, v]) => v === name)?.[0]
  const like = [name, spelled].filter(Boolean).map(w => `UPPER(STREETNAME) LIKE '%${w}%'`).join(' OR ')
  return `${HORRY}?${new URLSearchParams({ where: `StreetNum=${number} AND (${like})`, outFields: 'PIN,STREETNAME,UNIT,CITY,ZIPCODE', returnGeometry: 'false', f: 'json' })}`
}

type Facts = Record<string, { value: string; url: string }>
/** Keeps only what every matching record agrees on, so a building with many units never gets one unit's number. */
export function readHorry(raw: unknown, p: Property): Facts | undefined {
  const rows = (raw as { features?: { attributes?: Record<string, unknown> }[] } | null)?.features
  if (!Array.isArray(rows)) return undefined
  const street = p.street.trim().replace(/^\S+\s+/, '')
  let hits = rows.map(r => r.attributes ?? {}).filter(a => same(a.STREETNAME, street) && (!p.zip || String(a.ZIPCODE) === p.zip))
  if (p.unit) hits = hits.filter(a => same(a.UNIT, p.unit))
  const inCity = hits.filter(a => same(a.CITY, p.city))
  if (inCity.length) hits = inCity
  // The county may list a different town than the mailing address. One match is fine; several could be different places.
  else if (new Set(hits.map(a => a.CITY)).size > 1) return undefined
  if (!hits.length) return undefined
  const agreed = (k: string) => { const v = new Set(hits.map(a => String(a[k] ?? ''))); return v.size === 1 ? [...v][0]! : '' }
  const zip = agreed('ZIPCODE'), pin = /^(\d{3})(\d{2})(\d{2})(\d{4})$/.exec(agreed('PIN'))?.slice(1).join('-'), url = 'https://www.horrycountysc.gov/apps/gis/'
  return { county: { value: 'Horry', url }, ...(zip && { zip: { value: zip, url } }), ...(pin && { taxMap: { value: pin, url } }) }
}

/** Asks the county and the web at the same time. The county's answer wins. The web covers what the county does not publish, such as year built. */
export function lookEverywhere(web?: LookUp, get?: Get): LookUp {
  return async (prompt, p) => {
    const url = get && horryUrl(p)
    const [found, official] = await Promise.all([web?.(prompt, p).catch(() => undefined), url ? get!(url).then(r => readHorry(r, p)).catch(() => undefined) : undefined])
    return { ...(found && typeof found === 'object' ? found : {}), ...official }
  }
}
