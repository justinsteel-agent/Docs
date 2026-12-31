export type Severity = 'ok' | 'warn' | 'stop'
export interface Finding { severity: Severity; rule: string; message: string }

export type FieldType = 'text' | 'date' | 'money' | 'percent' | 'integer' | 'choice' | 'checkbox'
export interface FieldDef {
  key: string; label: string; documents: string[]; type: FieldType
  /**
   * Where the value comes from: "<intake|property|tenant|agent|crm|client1|client2|computed>:<path>",
   * "mark:<question>=<answer>" for an X box, or "fixed:<text>" for text that never changes. No documents means it is only a question.
   */
  source: string
  required: boolean; options?: string[]; weekday?: boolean; decision?: string
  /** Also takes "N days after Effective Date", written at this font size so it stays on the line. */
  relative?: string
  /** Roughly how many characters fit on the printed line. */
  fits?: number
  /** Applies only when an intake answer matches, such as "bonus=yes" or "paymentType!=cash". */
  when?: string
}
export interface RoleDef { key: string; label: string; kind: 'agent' | 'client'; routingOrder: number; required: boolean }
export interface DocumentDef { key: string; form: string; title: string; edition: string; when?: string }
export interface StandingRule { key: string; label: string; by: 'client' | 'agent' }
export interface PacketDef {
  id: string; version: number; name: string; state: string; needsProperty: boolean
  documents: DocumentDef[]; addOns: { packet: string; when: string }[]
  roles: RoleDef[]; fields: FieldDef[]; standing: StandingRule[]
  /** Initials the clients must give only when an intake answer matches. */
  conditionalInitials?: { key: string; label: string; when: string }[]
  /** Refuse to draft when nobody has confirmed the form editions within this many days. */
  editionCheckDays?: number
}

export interface Signer { name: string; email?: string; phone?: string; /** Agents only. */ license?: string }
export interface Property {
  street: string; unit?: string; city: string; zip: string; county: string; state: string
  taxMap?: string; yearBuilt?: number
  /** Names of facts a person has confirmed. Parcel data stays unverified until listed here. */
  confirmed: string[]
}
export interface Facts {
  packet: string
  signers: Record<string, Signer | undefined>
  property?: Property
  intake: Record<string, string | number | undefined>
}

export interface PacketMapping {
  templateId?: string; status: 'ready' | 'blocked'; blockedReason?: string
  documents?: Record<string, string>
  roles?: Record<string, { roleName: string; recipientId: string }>
  /** Role that holds the fill-in fields. */
  fieldRole?: string
  fields?: Record<string, string>
  standing?: Record<string, string>
  conditionalInitials?: Record<string, string>
  /** Conditional initial boxes the template leaves out. Each draft adds only the ones its deal needs. */
  placedInitials?: Record<string, { document: string; page: string; y: string; x: Record<string, string> }>
  /** REALTOR name preprinted on the blank forms. */
  printedAgent?: string
  signatures?: Record<string, string[]>
  /** Day a person last confirmed these forms are the current editions, as YYYY-MM-DD. */
  editionsConfirmed?: string
}
export interface Tenant {
  tenantId: string; team: string
  settings: Record<string, unknown> & { brokerageName: string }
  docusign: { accountId: string; baseUri: string; packets: Record<string, PacketMapping> }
}

export interface Plan {
  packets: PacketDef[]
  roles: RoleDef[]
  signers: Record<string, Signer>
  values: Record<string, string>
  /** Keys of the conditional initials this deal needs. */
  initials: string[]
  findings: Finding[]
}
