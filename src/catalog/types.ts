/**
 * Catalog model. A provider catalog is pinned to one exact provider version; every
 * field below maps to an attribute or nested block of that version's official schema
 * (checked by tests/catalog.test.ts against the snapshot in <provider>/schema.json).
 */

export type Lang = 'pt' | 'en'
export type L10n = Record<Lang, string>

/** Value stored for a field. The field definition says how to read it. */
export type Value = string | number | boolean | string[] | Record<string, string> | RefValue | RefItem[] | VarValue | BlockItem[] | null | undefined
/** Item of a `refs` list: a module resource, or a literal when the field allows it. */
export type RefItem = RefValue | string
export interface RefValue { $ref: string }
export interface VarValue { $var: ModuleVar }
export type BlockItem = Record<string, Value>
export type Values = Record<string, Value>

/** Module input variables a field may be bound to. */
export type ModuleVar = 'project_id' | 'region' | 'zone' | 'org_id' | 'billing_account' | 'vpn_shared_secret' | 'db_password' | 'github_owner' | 'aws_region'
export const MODULE_VARS: ModuleVar[] = ['project_id', 'region', 'zone', 'org_id', 'billing_account', 'vpn_shared_secret', 'db_password', 'github_owner', 'aws_region']

interface Base {
  /** Attribute / block name in the provider schema. */
  attr: string
  label: L10n
  help?: L10n
  /** The UI requires a value (may be stricter than the schema). */
  required?: boolean
  /** Hidden under "advanced" in the form. */
  advanced?: boolean
}

export interface Pattern { re: string; msg: L10n }

export interface StringField extends Base {
  kind: 'string'
  default?: string | VarValue
  placeholder?: string
  suggestions?: string[]
  pattern?: Pattern
  multiline?: boolean
  /** Module variables this field can be bound to. */
  vars?: ModuleVar[]
  cidr?: boolean
  /** The value may instead point to a resource of the module (e.g. `project` → a `google_project`). */
  ref?: RefTarget
  /** Written as `<sibling>/<sep>/<value>`, e.g. `name` of an org policy = `<parent>/policies/<constraint>`. */
  compose?: { attr: string; sep: string }
  /** Pre-fill `ref` with the latest matching resource. */
  autoLink?: boolean
  /** How a bound module variable is written, e.g. `organizations/{var}` → `"organizations/${var.org_id}"`. */
  varFormat?: string
  /** Function around the written expression, e.g. `base64encode({})`; multi-line text then goes as one quoted line. */
  wrap?: string
}
export interface NumberField extends Base { kind: 'number'; default?: number; min?: number; max?: number; integer?: boolean }
export interface BoolField extends Base { kind: 'bool'; default?: boolean }
export interface EnumField extends Base { kind: 'enum'; options: string[]; default?: string }
export interface ListField extends Base {
  kind: 'list'
  default?: string[]
  placeholder?: string
  suggestions?: string[]
  itemPattern?: Pattern
  cidr?: boolean
  /** Item separator while typing (regex source). Default: comma or newline. */
  split?: string
  /** Written as `[]` when empty: the schema requires the attribute but an empty list is a valid value. */
  keepEmpty?: boolean
}
export interface MapField extends Base { kind: 'map'; default?: Record<string, string>; keyPattern?: Pattern }
export interface RefField extends Base {
  kind: 'ref'
  /** Resource types that can be referenced. */
  targets: string[]
  /** Attribute of the referenced resource written to HCL. */
  output: RefOutput
  /** Pre-fill with the latest matching resource even when optional. */
  autoLink?: boolean
}
/** List of references, written as a list of expressions (e.g. `nat_ips`). */
export interface RefsField extends Base {
  kind: 'refs'
  targets: string[]
  output: RefOutput
  /** Wraps each expression, e.g. `projects/{}` → `"projects/${google_project.x.number}"`. */
  format?: string
  /** Literal items are allowed too, checked against this pattern. */
  literal?: Pattern
  placeholder?: string
}
/** Attribute of the referenced resource written to HCL. */
export type RefOutput = string
/** Where a string field may point: default output/format, optionally per target type. */
export interface RefTarget { targets: string[]; output: RefOutput; format?: string; byType?: Record<string, RefShape> }
export interface RefShape {
  output: RefOutput
  format?: string
  /**
   * Value built from several resources: a template where `{<resource id>.<output>}` becomes
   * `${<type>.<name>.<output>}`, e.g. a principalSet made of a WIF pool and a GitHub repository.
   * `null` when the other resources it needs are missing (validation reports it).
   */
  build?: (target: ResourceLike, resources: ResourceLike[]) => string | null
}
export interface BlockField extends Base {
  kind: 'block'
  fields: FieldDef[]
  min?: number
  max?: number
}

export type FieldDef = StringField | NumberField | BoolField | EnumField | ListField | MapField | RefField | RefsField | BlockField

export interface OutputDef { name: string; expr: string; description: L10n; when?: (v: Values) => boolean }

export interface Issue {
  severity: 'error' | 'warning'
  resource?: string
  /** Dotted path to the field, e.g. `boot_disk.0.initialize_params.0.image`. */
  path?: string
  msg: L10n
}

export interface ResourceDef {
  type: string
  label: L10n
  short: string
  description: L10n
  /** Glyph name in components/ResourceIcon.tsx. */
  icon: string
  color: string
  lane: string
  /** Suggested local name prefix. */
  prefix: string
  fields: FieldDef[]
  outputs: OutputDef[]
  /** One-line summary for the diagram. */
  summary: (v: Values) => string
  /** Resource-specific checks beyond required / pattern / CIDR. */
  validate?: (v: Values, ctx: ValidateCtx) => Omit<Issue, 'resource'>[]
  /** Registry docs page slug (resources/<slug>). */
  docs: string
  /** Arguments always written as-is (attr → HCL expression), e.g. `load_balancing_scheme = ""` for PSC. */
  fixed?: Record<string, string>
  /** GCP name for a new resource from the module name + local name; `null` leaves it empty. Default: RFC 1035 slug. */
  autoName?: (base: string) => string | null
  /** Key that must be unique among resources of this type. Default: the value of the first `nameAttrs`. */
  uniqueKey?: (v: Values) => string
  /** Extra values for a new resource, from the module name + local name (e.g. a numeric ID). */
  initValues?: (base: string) => Values
  /** Attributes filled by `autoName` on creation. Default: `['name']`. */
  nameAttrs?: string[]
  /** `lifecycle` meta-arguments (attr → HCL expression), e.g. `create_before_destroy = true`. */
  lifecycle?: Record<string, string>
  /** Group in the "Add" menu. */
  group: string
  /** Resources (ids) this one must wait for although nothing references them, e.g. the private services connection. */
  dependsOn?: (v: Values, resources: ResourceLike[]) => string[]
}

export interface GroupDef { id: string; label: L10n }

export interface ResourceLike { id: string; type: string; name: string; values: Values }
export interface ValidateCtx {
  self: ResourceLike
  resources: ResourceLike[]
}

export interface LaneDef { id: string; label: L10n; col: number; band: number }

export interface SchemaBlock {
  attributes?: Record<string, { description?: string }>
  block_types?: Record<string, { block: SchemaBlock }>
}

export interface ProviderDef {
  id: string
  name: string
  /** Local name in required_providers. */
  local: string
  source: string
  version: string
  terraformVersion: string
  lockFile: string
  /** Official schema snapshot (subset) for the pinned version. */
  schema: Record<string, { block: SchemaBlock }>
  resources: ResourceDef[]
  lanes: LaneDef[]
  groups: GroupDef[]
  /** Provider block arguments, bound to module variables. */
  providerArgs: { attr: string; var: ModuleVar }[]
  /** One or two letters shown as the provider logo. */
  mark: string
  /** File in the generated module holding this provider's resources. */
  file: string
}

export const isRef = (v: unknown): v is RefValue => typeof v === 'object' && v !== null && !Array.isArray(v) && typeof (v as RefValue).$ref === 'string'
export const isRefList = (v: unknown): v is RefItem[] => Array.isArray(v) && v.every((x) => isRef(x) || typeof x === 'string')
export const isVar = (v: unknown): v is VarValue => typeof v === 'object' && v !== null && !Array.isArray(v) && typeof (v as VarValue).$var === 'string'
