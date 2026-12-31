# Steel Group Docs

Turns the facts of a deal into a DocuSign draft for an agent to review. It creates drafts only; there is no send function.

- `packets/`: what each packet contains (documents, signers, fields, standing rules). No vendor details.
- `tenants/`: one file per market center: its firm name, defaults and DocuSign template mapping.
- `src/plan.ts`: checks the facts and works out documents, signers and values.
- `src/docusign.ts`: builds the DocuSign requests and checks the finished draft.
- `src/draft.ts`: runs an approved deal through DocuSign, start to finish. Refuses anything beyond creating and filling a draft.
- `src/docusign-api.ts`: the app's own DocuSign sign-in. Keys come from environment settings only.
- `src/docusign-connector.ts`: the same requests over the agent's DocuSign connection in Claude, for the chat page.
- `src/chat.ts`, `src/reader.ts`: the text conversation, and reading a whole deal from one message.
- `src/county.ts`: property lookup in Horry County's public records, reached through the agent's Zapier connection.
- `src/crm.ts`: SureSend contact lookup. Parked; nothing uses it.
- `preview/`: builds the private chat test page.
- `test/`: run with `npm test`; `npm run typecheck` checks types. Needs Node 22.18 or later. Test data is invented; never add client data.

Status and open items: [docs/R1-REPORT.md](docs/R1-REPORT.md).
