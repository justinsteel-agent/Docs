import { test } from 'node:test'
import assert from 'node:assert/strict'
import { horryUrl, lookEverywhere, readHorry } from '../src/county.ts'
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
