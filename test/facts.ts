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

/** A made-up financed offer with two buyers on a home built before 1978. */
export const offerFacts = (): Facts => ({
  packet: 'buyer-offer',
  signers: {
    buyersAgent: { name: 'TEST Buyers Agent', email: 'test.agent@example.com', phone: '(843) 555-0100', license: '00000' },
    buyer1: { name: 'TEST Buyer One', email: 'test.buyer1@example.com', phone: '(843) 555-0101' },
    buyer2: { name: 'TEST Buyer Two', email: 'test.buyer2@example.com', phone: '(843) 555-0102' },
  },
  property: { street: '100 Test Street', unit: '4B', city: 'Pawleys Island', zip: '29585', county: 'Georgetown', state: 'SC', taxMap: '04-0100-001-00-00', yearBuilt: 1965, confirmed: ['address', 'yearBuilt', 'taxMap'] },
  intake: {
    startDate: '2026-12-31', termMonths: 6, price: 450000, paymentType: 'financed', loanContingent: 'yes', loanType: 'conventional', loanTerm: '30', loanMaxPct: '80',
    loanApplyBy: '2027-01-08', loanApprovalBy: '2027-01-22', lender: 'TEST Lender', saleContingent: 'no', appraisalContingent: 'yes', closingDate: '2027-02-12',
    offerExpiresDate: '2027-01-05', offerExpiresTime: '5:00', offerExpiresHalf: 'PM', earnestMoney: 5000, earnestDate: '2027-01-08', escrowAgent: 'TEST Law Firm',
    dueDiligenceDeadline: '2027-01-19', terminationFee: '500', personalProperty: 'None. Property sold as-is.', sellerNotice: '1 Test Way, Test City, AL 36500', escrowDisputeFee: '95', cl100: 'yes', cl100By: 'seller', cl100Days: 15,
    sellerPaidCosts: '6,000', brokerCreditOption: 'A', brokerCredit: '4,000', closingAttorney: 'TEST Closing Attorney', sellerNames: 'TEST Seller One and TEST Seller Two',
    listingAgentName: 'TEST Listing Agent', listingBrokerage: 'TEST Realty', listingAgentEmail: 'test.listing@example.com', listingAgentPhone: '(843) 555-0199',
    buyerBrokerFeePct: 3, sellerMayPay: 'yes', protectionDays: 90,
  },
})
