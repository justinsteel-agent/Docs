# Release 1 report: December 31, 2026

**Release 1 is not finished. Listing and listing + lead paint work in the live DocuSign account. Buyer agency and buyer offer do not, and the app refuses to draft them.**

| Packet | Status | What is left |
|---|---|---|
| Listing | Works | Correct the firm name on the template |
| Listing, built before 1978 | Works, tested live | Same |
| Buyer agency | Blocked | The template has no fields or signature lines; rebuild it |
| Buyer offer | Blocked | The forms are added by hand today; the app has no confirmed way to pull them |

## What was tested
One invented listing (one seller, built 1965) was drafted in the live account, filled, read back and checked. It has six documents in order, one recipient per person, and every value matched. It was not sent. Two sellers and non-default fees passed in automated tests using the real template's fields, but were not filled live.

There is no app screen yet. In this test the assistant carried the requests to DocuSign through the connector. The app's own DocuSign connection comes with go-live approval.

## Problems found in the templates
1. **Wrong firm name.** The listing template prints "Keller Williams Realty" in four places. It should be "Keller Williams Pawleys Island". The app corrects each draft, but listings made by hand from this template probably carry the wrong name. Review those sent since November 2.
2. **Buyer agency has nothing to sign.** Renaming it and adding roles will not fix it.
3. **Unfilled blank.** The listing template says "To be listed in CCAR MLS by ______________ EOD." The app fills it.
4. **Fixed 6-month term.** The template's wording can contradict the end date. The app writes both from the same answer.
5. **Lead paint.** DocuSign does not force the seller to initial the knowledge and records choices. The app warns; someone must check before filing.
6. **Empty second seller.** One-seller files leave an unused signer. The app removes it.

## Fields with no data source
| Field | Decision |
|---|---|
| Listing fee, buyer's broker fee, unrepresented buyer fee | Ask every time; never assume 3% |
| MLS go-live date | Ask once; it also sets the end date |
| Tax map number | Fill once confirmed; otherwise leave blank and warn |
| Proof of funds date (cash offers) | Ask; do not assume two days |
| Earnest money, due diligence deadline, closing attorney, seller names | Ask once; leave blank and warn |

Year built and the address must be confirmed before any draft is made.

## Open questions: one recommendation each
Web findings below come from search summaries; the original pages were blocked here.

1. **KW policy:** get the market center's written approval before Release 5. Do not onboard outside agents before then.
2. **Command connection:** apply to KW's developer program (Command Launchpad). No official Command connector for AI assistants, and no documented way to submit compliance files automatically, was found. Plan on manual submission until KW says otherwise in writing.
3. **DocuSign:** run the go-live check now as a private integration for The Steel Group. Sources conflict on whether the REALTORS plan qualifies, and that check settles it. Join DocuSign's partner program before connecting other agents' accounts.
4. **Real usage:** log cost per packet from the first Release 2 draft, and set credit prices after 50 packets.
5. **Company, insurance, attorney:** have a South Carolina attorney settle the entity, terms and errors-and-omissions coverage before Release 5 billing.
6. **Form licensing:** ask SC REALTORS in writing whether an app may fill its forms for members. Keep blank forms out of this repository.
7. **Fields with no source:** use the table above.

## Needed from Justin
1. Rebuild buyer agency in DocuSign from its form library (those forms come with fields), with Buyer 1, Buyer 2 and Buyer's Agent as separate roles.
2. Correct the firm name on the listing template.
3. Reconnect DocuSign in Zapier. The current connection has expired, and the direct connector cannot edit or archive templates.
4. Run go-live under Apps & Keys in DocuSign.
5. For text messaging registration (not started): legal business name, EIN, business address, and the phone number provider.
6. Approve deleting the empty unnamed template and archiving the old listing template. Neither has been touched.

## Test drafts to delete
Four unsent drafts with invented signers. All subjects start with "TEST DRAFT - DO NOT SEND".
