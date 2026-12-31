import type { Facts } from '../src/types.ts'
/** Invented people and an invented address. Never put client data in this repo. */
export const listingFacts = (): Facts => ({
  packet: 'listing',
  signers: {
    listingAgent: { name: 'TEST Listing Agent', email: 'test.agent@example.com', phone: '(843) 555-0100' },
    seller1: { name: 'TEST Seller One', email: 'test.seller1@example.com' },
  },
  property: { street: '100 Test Street', unit: '4B', city: 'Pawleys Island', zip: '29585', county: 'Georgetown', state: 'SC', yearBuilt: 1965, confirmed: ['address', 'yearBuilt'] },
  intake: { startDate: '2027-01-04', mlsDate: '2027-01-15', termMonths: 6, listPrice: 450000, brokerFeePct: 3, buyerBrokerPct: 3, unrepresentedBuyerPct: 3 },
})
