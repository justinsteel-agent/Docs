# Steel Group Docs

Turns the facts of a deal into a DocuSign draft for an agent to review. It creates drafts only; there is no send function.

- `packets/`: what each packet contains (documents, signers, fields, standing rules). No vendor details.
- `tenants/`: one file per market center: its firm name, defaults and DocuSign template mapping.
- `src/plan.ts`: checks the facts and works out documents, signers and values.
- `src/docusign.ts`: builds the DocuSign requests and checks the finished draft.
- `test/`: run with `npm test`; `npm run typecheck` checks types. Needs Node 22.18 or later. Test data is invented; never add client data.

Status and open items: [docs/R1-REPORT.md](docs/R1-REPORT.md).
