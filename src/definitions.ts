import { readFileSync } from 'node:fs'
import type { PacketDef, Tenant } from './types.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'))

export const packetIds = ['listing', 'listing-lead-paint', 'buyer-agency', 'buyer-offer', 'offer-lead-paint'] as const

export function getPacketDefinition(id: string): PacketDef {
  if (!(packetIds as readonly string[]).includes(id)) throw new Error(`There is no packet called "${id}".`)
  return read(`packets/${id}.json`)
}
export const steelGroup = (): Tenant => read('tenants/steel-group.json')
