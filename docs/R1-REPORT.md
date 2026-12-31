# Release 1 report: December 31, 2026

**All four packets (listing, listing + lead paint, buyer agency, buyer offer) make a correct draft in the live DocuSign account. Release 1 still needs DocuSign go-live approval and Justin's layout check.**

| Packet | Status | What is left |
|---|---|---|
| Listing | Works | Nothing |
| Listing, built before 1978 | Works, tested live | Nothing |
| Buyer agency | Works, tested live | Look over one draft in DocuSign before first real use; replace the preprinted forms later |
| Buyer offer | Works, tested live | Signature and initial boxes on the 310 moved onto their lines December 31, 2026; Justin to glance at the result |

## What was tested
One invented listing (one seller, built 1965) was drafted in the live account, filled, read back and checked. It has six documents in order, one recipient per person, and every value matched. It was not sent. Two sellers and non-default fees passed in automated tests using the real template's fields, but were not filled live.

One invented buyer agency packet (two buyers, every optional fee turned on) was drafted from the new template, filled, read back and checked. It has six documents, three signers, and every value matched. It was not sent. One buyer with no extra fees passed in automated tests only. Field positions were checked by drawing them on the blank forms; nobody has signed a test copy yet.

There is no app screen yet. In these tests the assistant carried the requests to DocuSign through the connector. The app's own DocuSign connection comes with go-live approval.

## Problems found in the templates
1. **Wrong firm name.** Fixed December 31, 2026. The listing template printed "Keller Williams Realty" in four places and now says "Keller Williams Pawleys Island". Listings sent from it between November 2 and the fix probably carry the wrong name, so review those.
2. **Buyer agency had nothing to sign.** Fixed December 31, 2026. The old "TSG - Purchase Offer" template is now "TSG - Buyer Agency", with roles, fields, initials and signatures.
3. **Unfilled blank.** The listing template says "To be listed in CCAR MLS by ______________ EOD." The app fills it.
4. **Fixed 6-month term.** The template's wording can contradict the end date. The app writes both from the same answer.
5. **Lead paint.** DocuSign does not force the seller to initial the knowledge and records choices. The app warns; someone must check before filing.
6. **Empty second seller.** One-seller files leave an unused signer. The app removes it.

7. **Preprinted names.** The blank forms carry "Justin Steel" as the REALTOR and "Keller Williams Innovate South" in the footer; the KW disclosure names KW Innovate South in its text. Use them for now (Justin, December 31, 2026) and replace them with clean blanks later. The app warns when the agent is anyone else.
8. **Email subject lines.** The listing and outbound referral templates still say "The Steel Group at Keller Williams Realty" in the email subject. Not changed.

## Buyer agency rules (Justin, December 31, 2026)
- The Buyer's Agent signs first, then the buyers, so buyers sign the final terms.
- Dual and designated agency: buyers initial "may be considered" on both.
- Asked every time, never assumed: property type, end date, broker fee, whether the seller may be asked to pay, bonus, retainer, administrative fee, protection period.
- Broker fee is a percentage only. A flat fee needs a template change.
- A bonus, retainer or administrative fee makes the buyers' initials next to it required.
- SCR 120 (seller to buyer's broker compensation) stays in the packet with the firm and buyer names filled. Nobody signs it there; it is completed with the seller once there is a property.
- The form has no start date. The term starts when the last person signs.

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
1. Open the buyer agency test draft in DocuSign and confirm it looks right.
2. Finish DocuSign's identity verification, then go-live under Apps & Keys.
3. Done December 31, 2026: DocuSign reconnected in Zapier; firm name corrected on the listing template.
4. For text messaging registration (not started): legal business name, EIN, business address, and the phone number provider.
5. Done December 31, 2026: the empty unnamed template was deleted, and the old listing template was renamed "ZZ ARCHIVED - DO NOT USE". DocuSign has no archive button; it can be renamed back.

## Test drafts
The five older test drafts were deleted December 31, 2026. One is kept for Justin's layout review: "TEST DRAFT - DO NOT SEND - Buyer Agency Agreement".

## Approved deal to DocuSign draft (December 31, 2026)
Built: on approval the app creates the draft, removes unused signer slots, fills every field, reads it back and checks it. The draft's subject starts with NOT READY until every check passes, so a half-finished draft is never mistaken for a good one.

- Proven live with one invented buyer and no extra fees: the app's exact requests were relayed to DocuSign through Zapier, and all checks passed. It was not sent.
- Not proven: the app signing in to DocuSign by itself. That needs the go-live approval.
- The app can only create drafts, fill them, read them and remove an unused signer slot. Requests to send, void or delete a draft are refused in code.
- If DocuSign does not answer when creating a draft, the app does not try again, so it cannot make duplicates. It asks the agent to look first.
- Settings to add in Netlify after go-live: DOCUSIGN_INTEGRATION_KEY, DOCUSIGN_USER_ID, DOCUSIGN_PRIVATE_KEY.
- Connected to the chat page through the agent's own DocuSign connection in Claude, so it does not wait for go-live. Checked in a browser against a stand-in for DocuSign. The first real run from the page is Justin's to make, because Claude asks the signed-in person for permission.
- Drafts from the page are titled TEST DRAFT - DO NOT SEND and use a sample agent. Made-up clients only.
- The SureSend number cannot forward texts, so texting waits for a separate number.

## Text chat proof of concept (December 31, 2026)
The conversation is built for buyer agency and listing: one line or the whole deal in, questions only for what is missing, a summary, and approval only on YES. It is tested with made-up clients. It is not connected to a phone number or to DocuSign.

- Not handled by text: flat broker fees, an administrative fee as the only fee, more than two clients.
- Before connecting a number: allow only Justin's cell, verify that each message really came from the phone provider, and confirm the white-label provider can forward incoming texts to the app.

### How the conversation works (rebuilt December 31, 2026)
The first version read each message alone and answered with canned lines when it found no facts. Justin tested it and it failed. Now Claude sees the whole conversation with every message, answers questions, and picks up facts given earlier.

Fixed rules still own what matters:
- A fact counts only if the agent's own words support it. The assistant's words never count, and an old message cannot undo a correction.
- Every fact passes the same checks as a typed answer. The app decides what is missing and writes the summary.
- Only a plain YES straight after the summary approves. YES to any other question does not.
- Short, clearly shaped answers such as an email or a percentage skip Claude, so they are instant.

Property lookup: for a listing, the app searches the web for county, ZIP, year built and tax map number, names the site each came from, and records nothing until the agent agrees. It does not read county records directly.

- Tested with real Claude on made-up conversations, including Justin's own failing messages. Replies took 2 to 6 seconds and a lookup about 25 seconds. One public commercial address was looked up; the results came from a listing site, not the county.
- The test page uses the viewer's own Claude account, which may run a different model. The text version will use Justin's Claude API account, with the key stored in Netlify.
- Justin approved the 30-day data retention the model requires (December 31, 2026).
- Optional lines nobody mentioned are left blank and shown in the summary, not asked.

### County records (December 31, 2026)
Horry County publishes address and parcel data for anyone to query, with no login. The app now has code that turns an address into county, ZIP and PIN from it. Tried on two public addresses: about half a second each.

- The chat page reaches it through Justin's Zapier connection ("Webhooks by Zapier", fetch only). The page is not given Zapier's general tools, which could also reach Gmail and Drive.
- First try from Justin's phone (December 31, 2026) failed: Zapier returned an error, so that answer came from the web search. The page now tries other request formats and shows Zapier's reason if all fail. Not yet proven from the page.
- The town or ZIP must match the county's record, so a Pawleys Island address never picks up the same street in Conway.
- Horry's open data has no year built. That still comes from the web search or the agent.
- The county's newer parcel service asks for a login, so the app does not use it. Owner names are never requested.
- qPublic (checked December 31, 2026): not usable. It returned a bot check to our automated request, and its published access rules bar AI assistants, Claude included. 20 of the 46 South Carolina counties, Georgetown among them, are listed on qPublic or its sister site Beacon. The app must not work around this, in Chrome or otherwise.
- Georgetown runs its own map server too, and a search listing shows a parcel layer on it. Not confirmed: its security certificate expired December 12, 2026, so no data was read. Recheck after the county renews it.
- **Earmarked, not started:** RentCast, a licensed nationwide property data company, for counties without open data and for year built. Justin's decision, December 31, 2026: add it after the working version is complete. First step then: test about 10 public addresses before building on it. Its key belongs on the app's own server, not in the page.

### SureSend lookup (parked)
Justin moved this to later on December 31, 2026. The code is kept but switched off everywhere.

Once the chat has the clients' names, it fills in email and cell from SureSend and labels them in the summary. Only exact name matches count. If two contacts share a name, the agent picks. Contact details found this way are not sent to Claude.

- Read-only. Updating SureSend from an approved contract is not built.
- When it is picked up again, the app needs its own SureSend access, kept in Netlify.

## Seller's property condition disclosure (decided December 31, 2026)
Stays in the third-party system that interviews the seller. It is left out of the listing packet on purpose. Revisit after the listing, buyer agency and offer packets work on real deals.

### First draft made from the chat page (December 31, 2026)
The page created its first live DocuSign draft, a made-up listing at 100 Test St. Read back afterward: right six forms (lead paint included), two signers, price, dates and fees filled in, never sent.

- It looked blank on Justin's phone. Cause found: DocuSign leaves filled-in values off the pages until an envelope is sent. A download of the same draft is blank too. The values are there as fields.
- The chat now links to DocuSign's fields screen and says how many blanks were filled. How that screen looks on a phone has not been checked.
- The chat says "create the draft", not "approve".

## Filled-in preview (Dec 31, 2026)

- The chat page now shows the finished draft's forms filled in, drawn from the values and positions DocuSign returns for the draft, over pictures of the blank forms.
- A form whose document name or page count no longer matches its saved picture is not drawn. The page says to check it in DocuSign. When a form edition changes, its pictures must be replaced.
- The pictures of the blank forms are not in this repository.

Found with it, and fixed in the live DocuSign templates on Dec 31, 2026 with Justin's approval:
- Lead Paint: the Property Address line had no field. It now fills in.
- Listing agreement, last page: the email and phone for two owners, and the owner address, had no fields. They now fill in. The chat asks for each seller's cell and the owner's mailing address (SAME for the property, or SKIP).
- The unrepresented buyer field is now named "Unrepresented Buyer Fee Pct". The chat summary shows the total with the listing fee, because the form adds the two.
- Checked with one invented two-seller listing with lead paint, left as an unsent draft: the app's requests were relayed to DocuSign by hand, every value read back correctly, and the values were seen on the right lines. The live page itself has not yet made a listing draft with the new fields.

## Buyer offer template (approved December 31, 2026)
Justin changed the "no template for offers" rule. The app will use one "TSG - Buyer Offer" template.

- Why: DocuSign's published eSignature specification has no Form Library calls. DocuSign Rooms does, but it is a separate product and connection; whether this account has it is not confirmed.
- The risk is a stale form. The app refuses to draft an offer unless a person confirmed the form editions in the last 30 days. In effect now. The current confirmation is dated December 31, 2026.
- Forms: 310, 130, 110, 610, and 315 when built before 1978. All but 310 are already in the other templates.
- Waiting on: a blank 310, saved as a draft in DocuSign.
- **Live proof, December 31, 2026.** One invented financed offer (two buyers, built 1965) was drafted, filled, read back and checked: five forms, three signers, 61 values, no problems. It was not sent. Cash offers were tested on the saved copy of that draft.
- The first live draft failed the check because DocuSign had not kept the fields on the lead paint template. They were added again, read back, and the second draft passed.
- **Open: box height.** Signature and initial boxes on the 310 sit about 20 points lower against the line than on the 130, 110, 610 and 315. The 310 uses the SCAR library's positions; the others match Justin's existing templates. He compares 310 page 9 with 130 page 4 in DocuSign, and the wrong set gets moved.
- Left for the agent to tick when signing first: HOA fees and assessments, CL-100, property condition disclosure, escrow interest, and the FHA/VA addendum.
- Sellers are not signers. Their side comes back through the listing agent.
