import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FETCH, horryUrl, lookEverywhere, readHorry, throughZapier, ZAPIER } from '../src/county.ts'
import { newSession } from '../src/chat.ts'
import { steelGroup } from '../src/definitions.ts'
import { converse } from '../src/reader.ts'
import type { Property } from '../src/types.ts'

const at = (street: string, more: Partial<Property> = {}): Property => ({ street, city: 'Conway', zip: '', county: '', state: 'SC', confirmed: ['address'], ...more })
const row = (PIN: number, STREETNAME: string, UNIT: string | null = null, CITY = 'Conway', ZIPCODE = 29526) => ({ attributes: { PIN, STREETNAME, UNIT, CITY, ZIPCODE } })
const values = (r: ReturnType<typeof readHorry>) => r && Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.value]))
const rows = (...features: object[]) => ({ features })

test('a county record is matched however the street is written', () => {
  const raw = rows(row(36800000016, 'SECOND AVE'), row(35109020037, 'SECOND AVE N'))
  assert.deepEqual(values(readHorry(raw, at('1301 2nd Avenue'))), { county: 'Horry', zip: '29526', taxMap: '368-00-00-0016' })
  assert.match(decodeURIComponent(horryUrl(at('1301 2nd Avenue'))!).replace(/\+/g, ' '), /StreetNum=1301 AND \(UPPER\(STREETNAME\) LIKE '%2ND%' OR UPPER\(STREETNAME\) LIKE '%SECOND%'\)/)
})

test('units and towns are never mixed up', () => {
  const units = rows(row(36800000016, 'TEST ST', 'A'), row(36800000017, 'TEST ST', 'B'))
  assert.equal(values(readHorry(units, at('5 Test St')))!.taxMap, undefined)
  assert.equal(values(readHorry(units, at('5 Test St', { unit: 'B' })))!.taxMap, '368-00-00-0017')
  assert.equal(readHorry(units, at('5 Test St', { unit: 'C' })), undefined)
  const towns = rows(row(1, 'TEST ST', null, 'Loris'), row(2, 'TEST ST', null, 'Aynor'))
  assert.equal(readHorry(towns, at('5 Test St')), undefined)
  const conway = rows(row(36800000016, 'TEST ST'))
  assert.equal(readHorry(conway, at('5 Test St', { city: 'Pawleys Island' })), undefined)
  assert.equal(readHorry(conway, at('5 Test St', { city: 'Pawleys Island', zip: '29585' })), undefined)
  assert.equal(values(readHorry(conway, at('5 Test St', { city: 'Red Hill', zip: '29526' })))!.taxMap, '368-00-00-0016')
  assert.equal(readHorry({ ...conway, exceededTransferLimit: true }, at('5 Test St')), undefined)
  assert.equal(horryUrl(at('5 Test St', { county: 'Georgetown' })), undefined)
  assert.equal(readHorry({ error: {} }, at('5 Test St')), undefined)
})

test('the address cannot change the query', () => {
  assert.doesNotMatch(decodeURIComponent(horryUrl(at("5 Test' OR 1=1 --"))!), /TEST'|--|1=1/)
  assert.equal(horryUrl(at('Lot 5')), undefined)
})

test('the county wins over the web, and either can fail', async () => {
  const web = async () => ({ zip: { value: '29999', url: 'https://x.example' }, yearBuilt: { value: '1965', url: 'https://x.example' } })
  const get = async () => rows(row(36800000016, 'TEST ST')), down = async () => { throw new Error('down') }
  const both = await lookEverywhere(web, get)('', at('5 Test St')) as Record<string, { value: string }>
  assert.deepEqual([both.zip!.value, both.yearBuilt!.value, both.taxMap!.value], ['29526', '1965', '368-00-00-0016'])
  assert.equal((await lookEverywhere(down, get)('', at('5 Test St')) as typeof both).county!.value, 'Horry')
  assert.equal((await lookEverywhere(web, down)('', at('5 Test St')) as typeof both).zip!.value, '29999')
})

test('the page asks Zapier only to fetch the county address', async () => {
  const calls: unknown[][] = []
  const get = throughZapier(async (...a) => { calls.push(a); return { payload: { results: [rows(row(36800000016, 'TEST ST'))] } } })
  assert.equal((await lookEverywhere(undefined, get)('', at('5 Test St')) as Record<string, { value: string }>).taxMap!.value, '368-00-00-0016')
  const [server, tool, input] = calls[0] as [string, string, { url: string; data: Record<string, string> }]
  assert.deepEqual([server, tool, calls.length], [ZAPIER, FETCH, 1])
  assert.match(input.url, /^https:\/\/www\.horrycountysc\.gov\/[^?]+\/query$/)
  assert.match(input.data.where!, /^StreetNum=5 AND /)
  assert.doesNotMatch(input.data.outFields!, /owner/i)
})

test('Zapier is asked again another way only when it rejects the request', async () => {
  const raw = rows(row(36800000016, 'TEST ST')), run = async (answers: unknown[]) => {
    let n = 0
    const get = throughZapier(async () => { const a = answers[n++]; if ((a as { code?: string }).code) throw a; return { payload: { results: [a] } } })
    return { got: await get('https://www.horrycountysc.gov/x?f=json').catch(e => e.message), n }
  }
  const bad = { code: 'tool_error', message: 'why' }
  assert.deepEqual(await run([bad, raw]), { got: raw, n: 2 })
  assert.deepEqual(await run([bad, bad, bad]), { got: 'why', n: 3 })
  assert.deepEqual(await run([{ code: 'approval_required', message: 'no' }]), { got: 'no', n: 1 })
})

test('a town given in its own message still starts the lookup', async () => {
  const s = newSession({ name: 'A', email: 'a@example.com', phone: '(843) 555-0100' }, '2026-12-31'), tenant = steelGroup()
  const ask = async () => ({ packet: 'listing', answers: [{ id: 'names', answer: 'Pat Sample', quote: 'Pat Sample' }, { id: 'contact1', answer: 'pat@example.com 843-555-0101', quote: 'pat@example.com 843-555-0101' }, { id: 'address', answer: '5 Test St', quote: '5 Test St' }], reply: '' })
  const look = lookEverywhere(undefined, async () => rows(row(36800000016, 'TEST ST')))
  assert.match((await converse(s, 'New listing for Pat Sample, pat@example.com 843-555-0101, at 5 Test St', tenant, ask, look)).message, /What city is it in\?$/)
  assert.match((await converse(s, 'Conway', tenant, async () => ({ packet: 'listing', answers: [{ id: 'city', answer: 'Conway', quote: 'Conway' }], reply: '' }), look)).message, /368-00-00-0016 \(horrycountysc\.gov\)/)
})
