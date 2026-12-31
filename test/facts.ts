import type { Facts } from '../src/types.ts'
/** Every optional fee turned on, so each field on the form gets used. */
export const buyerFacts = (): Facts => ({
  packet: 'buyer-agency',
  signers: {
    buyersAgent: { name: 'TEST Buyers Agent', email: 'ba@example.com', phone: '(843) 555-0102' },
    buyer1: { name: 'TEST Buyer One', email: 'b1@example.com', phone: '(843) 555-0101' },
    buyer2: { name: 'TEST Buyer Two', email: 'b2@example.com', phone: '(843) 555-0103' },
  },
  intake: {
    startDate: '2027-01-04', termMonths: 6, propertyType: 'Residential', generalDescription: 'Single family home, 3 or more bedrooms', priceRange: '$400,000 to $550,000',
    generalLocation: 'Georgetown and Horry counties', preferredTerms: 'Conventional loan', buyerBrokerFeePct: 3, sellerMayPay: 'yes',
    bonus: 'yes', bonusAmount: 1000, retainer: 'yes', retainerAmount: 500, retainerCredited: 'yes',
    adminFee: 'yes', adminFeeAmount: 295, adminFeeDue: 'days', adminFeeDays: 10, adminFeeTreatment: 'not credited', protectionDays: 90, extraTerm1: 'None',
  },
})

/** Invented people and an invented address. Never put client data in this repo. */
export const listingFacts = (): Facts => ({
  packet: 'listing',
  signers: {
    listingAgent: { name: 'TEST Listing Agent', email: 'test.agent@example.com', phone: '(843) 555-0100' },
    seller1: { name: 'TEST Seller One', email: 'test.seller1@example.com', phone: '(843) 555-0101' },
  },
  property: { street: '100 Test Street', unit: '4B', city: 'Pawleys Island', zip: '29585', county: 'Georgetown', state: 'SC', yearBuilt: 1965, confirmed: ['address', 'yearBuilt'] },
  intake: { startDate: '2027-01-04', mlsDate: '2027-01-15', termMonths: 6, listPrice: 450000, brokerFeePct: 3, buyerBrokerPct: 3, unrepresentedBuyerPct: 3, ownerAddress: 'same' },
})
