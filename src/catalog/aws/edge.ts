import { isRef, isRefList, type BlockItem, type ResourceDef, type Values } from '../types'
import { find, type Out, refTo, tagsField, vpcField } from './common'

const edge = 'aws-edge'

const first = (v: Values[string]) => (v as BlockItem[] | undefined)?.[0]
const slug = (b: string, max: number) => b.replace(/_/g, '-').replace(/[^A-Za-z0-9-]/g, '-').slice(0, max).replace(/-+$/, '')
const DOMAIN = { re: '^(\\*\\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}\\.?$', msg: { pt: 'Domínio em minúsculas, ex.: app.example.com.', en: 'Lowercase domain, e.g. app.example.com.' } }
const fqdn = (s: unknown) => String(s ?? '').toLowerCase().replace(/\.$/, '')

/** First DNS validation record of a certificate (one per domain; the module covers the main domain). */
const VALIDATION = 'tolist({}.domain_validation_options)[0]'

// ------------------------------------------------------------------ ACM

export const acmCertificate: ResourceDef = {
  type: 'aws_acm_certificate',
  label: { pt: 'Certificado TLS (ACM)', en: 'TLS certificate (ACM)' },
  short: 'Certificate',
  description: { pt: 'Certificado público gratuito, renovado pela AWS, para ALB, CloudFront e API Gateway. Para CloudFront crie em us-east-1.', en: 'Free public certificate, renewed by AWS, for ALB, CloudFront and API Gateway. For CloudFront create it in us-east-1.' },
  icon: 'cert', color: '#dd344c', lane: 'aws-dns-record', group: edge, prefix: 'cert', docs: 'acm_certificate',
  autoName: () => null, uniqueKey: (v) => `${String(v.domain_name ?? '')}|${((v.subject_alternative_names as string[] | undefined) ?? []).join(',')}`,
  lifecycle: { create_before_destroy: 'true' },
  fields: [
    { attr: 'domain_name', kind: 'string', label: { pt: 'Domínio', en: 'Domain' }, required: true, placeholder: 'app.example.com', pattern: DOMAIN },
    { attr: 'subject_alternative_names', kind: 'list', label: { pt: 'Outros domínios', en: 'Other domains' }, placeholder: '*.example.com', itemPattern: DOMAIN },
    { attr: 'validation_method', kind: 'enum', label: { pt: 'Validação', en: 'Validation' }, help: { pt: 'DNS renova sozinho enquanto o registro existir.', en: 'DNS renews by itself while the record exists.' }, options: ['DNS', 'EMAIL'], default: 'DNS' },
    { attr: 'key_algorithm', kind: 'enum', label: { pt: 'Algoritmo', en: 'Algorithm' }, options: ['RSA_2048', 'EC_prime256v1', 'EC_secp384r1'], advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'certificate_arn', expr: 'arn', description: { pt: 'ARN do certificado', en: 'Certificate ARN' } }],
  summary: (v) => String(v.domain_name ?? '—'),
  validate: (v, ctx) => {
    const out: Out = []
    if (v.validation_method === 'EMAIL') out.push({ severity: 'warning', path: 'validation_method', msg: { pt: 'Validação por e-mail exige clicar num link a cada renovação.', en: 'Email validation needs a link click on every renewal.' } })
    const sans = ((v.subject_alternative_names as string[] | undefined) ?? []).filter((d) => fqdn(d) !== fqdn(v.domain_name))
    const records = ctx.resources.filter((r) => r.type === 'aws_route53_record' && (isRef(r.values.name) && r.values.name.$ref === ctx.self.id))
    if (sans.length && records.length) out.push({ severity: 'warning', path: 'subject_alternative_names', msg: { pt: 'O registro de validação deste módulo cobre só o domínio principal; domínios extras (exceto o curinga do mesmo domínio) precisam de registros próprios.', en: 'This module’s validation record covers only the main domain; extra domains (except the wildcard of the same domain) need their own records.' } })
    return out
  },
}

export const acmValidation: ResourceDef = {
  type: 'aws_acm_certificate_validation',
  label: { pt: 'Validação do certificado', en: 'Certificate validation' },
  short: 'Cert validation',
  description: { pt: 'Espera o certificado ser emitido. Use o ARN dela no CloudFront e no ALB para não usar um certificado pendente.', en: 'Waits for the certificate to be issued. Use its ARN in CloudFront and the ALB so a pending certificate is never used.' },
  icon: 'cert', color: '#b0293d', lane: 'aws-dns-record', group: edge, prefix: 'cert_validation', docs: 'acm_certificate_validation',
  autoName: () => null, uniqueKey: (v) => JSON.stringify(v.certificate_arn ?? ''),
  fields: [
    refTo('certificate_arn', { pt: 'Certificado', en: 'Certificate' }, ['aws_acm_certificate'], 'arn', { required: true }),
    { attr: 'validation_record_fqdns', kind: 'refs', label: { pt: 'Registros de validação', en: 'Validation records' }, targets: ['aws_route53_record'], output: 'fqdn' },
  ],
  outputs: [],
  summary: (v) => `${isRefList(v.validation_record_fqdns) ? v.validation_record_fqdns.length : 0} record(s)`,
  validate: (v, ctx) => {
    const cert = find(ctx, v.certificate_arn)
    if (cert?.values.validation_method !== 'EMAIL' && !(isRefList(v.validation_record_fqdns) && v.validation_record_fqdns.length)) return [{ severity: 'warning', path: 'validation_record_fqdns', msg: { pt: 'Sem os registros DNS a validação só termina se eles existirem fora deste módulo.', en: 'Without the DNS records validation only finishes if they exist outside this module.' } }]
    return []
  },
}

// ------------------------------------------------------------------ Route 53

export const route53Zone: ResourceDef = {
  type: 'aws_route53_zone',
  label: { pt: 'Zona DNS (Route 53)', en: 'DNS zone (Route 53)' },
  short: 'Hosted zone',
  description: { pt: 'Zona pública (aponte os NS no registrador) ou privada, visível só nas VPCs associadas.', en: 'Public zone (point the NS records at your registrar) or private, visible only in the associated VPCs.' },
  icon: 'dns', color: '#8c4fff', lane: 'aws-dns', group: edge, prefix: 'zone', docs: 'route53_zone',
  autoName: () => null, uniqueKey: (v) => `${fqdn(v.name)}|${v.vpc ? 'private' : 'public'}`,
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Domínio', en: 'Domain' }, required: true, placeholder: 'example.com', pattern: DOMAIN },
    { attr: 'comment', kind: 'string', label: { pt: 'Comentário', en: 'Comment' }, default: 'Managed by Terraform' },
    { attr: 'vpc', kind: 'block', label: { pt: 'VPC (zona privada)', en: 'VPC (private zone)' }, fields: [vpcField()] },
    { attr: 'force_destroy', kind: 'bool', label: { pt: 'Apagar mesmo com registros', en: 'Delete even with records' }, advanced: true },
    tagsField,
  ],
  outputs: [
    { name: 'zone_id', expr: 'zone_id', description: { pt: 'ID da zona', en: 'Zone ID' } },
    { name: 'name_servers', expr: 'name_servers', description: { pt: 'Servidores de nome (configure no registrador)', en: 'Name servers (set them at your registrar)' }, when: (v) => !v.vpc },
  ],
  summary: (v) => `${String(v.name ?? '—')}${v.vpc ? ' · private' : ''}`,
  validate: (v) => (typeof v.name === 'string' && v.name.startsWith('*.') ? [{ severity: 'error', path: 'name', msg: { pt: 'Zona não pode ser curinga.', en: 'A zone cannot be a wildcard.' } }] : []),
}

const ALIAS_TARGETS = ['aws_lb', 'aws_cloudfront_distribution']
const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'NS', 'SRV', 'CAA']

export const route53Record: ResourceDef = {
  type: 'aws_route53_record',
  label: { pt: 'Registro DNS', en: 'DNS record' },
  short: 'Record',
  description: { pt: 'A, AAAA, CNAME, TXT, MX… ou alias para um ALB ou CloudFront. Aponte o nome para um certificado ACM para criar o registro de validação.', en: 'A, AAAA, CNAME, TXT, MX… or an alias to an ALB or CloudFront. Point the name at an ACM certificate to create its validation record.' },
  icon: 'record', color: '#8c4fff', lane: 'aws-dns-record', group: edge, prefix: 'record', docs: 'route53_record',
  autoName: () => null,
  uniqueKey: (v) => `${JSON.stringify(v.zone_id ?? '')}|${JSON.stringify(v.name ?? '')}|${String(v.type ?? '')}|${String(v.set_identifier ?? '')}`,
  fields: [
    refTo('zone_id', { pt: 'Zona', en: 'Zone' }, ['aws_route53_zone'], 'zone_id', { required: true, placeholder: 'Z0123456789ABCDEFGHIJ' }),
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, placeholder: 'www.example.com', ref: { targets: ['aws_acm_certificate'], output: `${VALIDATION}.resource_record_name` } },
    { attr: 'type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: RECORD_TYPES, default: 'A', required: true },
    { attr: 'ttl', kind: 'number', label: { pt: 'TTL (s)', en: 'TTL (s)' }, help: { pt: 'Não use com alias.', en: 'Not used with an alias.' }, default: 300, min: 0, max: 2147483647, integer: true },
    { attr: 'records', kind: 'refs', label: { pt: 'Valores', en: 'Values' }, targets: ['aws_acm_certificate'], output: `${VALIDATION}.resource_record_value`, literal: { re: '^\\S.*$', msg: { pt: 'Valor do registro.', en: 'Record value.' } }, placeholder: '203.0.113.10' },
    { attr: 'alias', kind: 'block', label: { pt: 'Alias (ALB, CloudFront)', en: 'Alias (ALB, CloudFront)' }, max: 1, fields: [
      { attr: 'name', kind: 'string', label: { pt: 'Destino', en: 'Target' }, required: true, ref: { targets: ALIAS_TARGETS, output: 'dns_name', byType: { aws_cloudfront_distribution: { output: 'domain_name' } } }, autoLink: true },
      { attr: 'zone_id', kind: 'string', label: { pt: 'Zona do destino', en: 'Target zone' }, required: true, ref: { targets: ALIAS_TARGETS, output: 'zone_id', byType: { aws_cloudfront_distribution: { output: 'hosted_zone_id' } } }, autoLink: true },
      { attr: 'evaluate_target_health', kind: 'bool', label: { pt: 'Avaliar saúde do destino', en: 'Evaluate target health' }, required: true, default: false },
    ] },
    { attr: 'set_identifier', kind: 'string', label: { pt: 'Identificador (roteamento ponderado etc.)', en: 'Identifier (weighted routing etc.)' }, advanced: true },
    { attr: 'allow_overwrite', kind: 'bool', label: { pt: 'Sobrescrever registro existente', en: 'Overwrite existing record' }, advanced: true },
  ],
  outputs: [],
  summary: (v) => `${String(v.type ?? 'A')}${v.alias ? ' alias' : ''} · ${isRef(v.name) ? 'ACM validation' : String(v.name ?? '—')}`,
  validate: (v, ctx) => {
    const out: Out = []
    const alias = first(v.alias)
    const recs = isRefList(v.records) ? v.records : []
    const cert = find(ctx, v.name)
    if (alias && recs.length) out.push({ severity: 'error', path: 'records', msg: { pt: 'Alias não leva valores.', en: 'An alias takes no values.' } })
    if (alias && v.ttl !== undefined && v.ttl !== null) out.push({ severity: 'error', path: 'ttl', msg: { pt: 'Alias não leva TTL; apague o TTL.', en: 'An alias takes no TTL; clear the TTL.' } })
    if (alias && !['A', 'AAAA'].includes(String(v.type))) out.push({ severity: 'error', path: 'type', msg: { pt: 'Alias para ALB ou CloudFront usa tipo A ou AAAA.', en: 'An alias to an ALB or CloudFront uses type A or AAAA.' } })
    if (!alias && !recs.length) out.push({ severity: 'error', path: 'records', msg: { pt: 'Informe os valores ou um alias.', en: 'Set the values or an alias.' } })
    if (!alias && (v.ttl === undefined || v.ttl === null)) out.push({ severity: 'error', path: 'ttl', msg: { pt: 'Registros com valores precisam de TTL.', en: 'Records with values need a TTL.' } })
    if (v.type === 'CNAME' && recs.length > 1) out.push({ severity: 'error', path: 'records', msg: { pt: 'CNAME aceita um único valor.', en: 'A CNAME takes a single value.' } })
    if (cert) {
      if (v.type !== 'CNAME') out.push({ severity: 'error', path: 'type', msg: { pt: 'O registro de validação do ACM é CNAME.', en: 'The ACM validation record is a CNAME.' } })
      if (!recs.some((x) => isRef(x) && x.$ref === cert.id)) out.push({ severity: 'error', path: 'records', msg: { pt: `Use o certificado ${cert.name} também como valor.`, en: `Use certificate ${cert.name} as the value too.` } })
      if (cert.values.validation_method === 'EMAIL') out.push({ severity: 'error', path: 'name', msg: { pt: 'O certificado usa validação por e-mail.', en: 'The certificate uses email validation.' } })
    }
    const zone = find(ctx, v.zone_id)
    if (zone && v.type === 'CNAME' && typeof v.name === 'string' && fqdn(v.name) === fqdn(zone.values.name)) out.push({ severity: 'error', path: 'type', msg: { pt: 'CNAME não pode ficar no topo da zona; use um alias A.', en: 'A CNAME cannot sit at the zone apex; use an A alias.' } })
    if (zone && typeof v.name === 'string' && v.name.includes('.') && !fqdn(v.name).endsWith(fqdn(zone.values.name))) out.push({ severity: 'error', path: 'name', msg: { pt: `O nome não pertence à zona ${String(zone.values.name)}.`, en: `The name is not in zone ${String(zone.values.name)}.` } })
    return out
  },
}

// ------------------------------------------------------------------ CloudFront

export const originAccessControl: ResourceDef = {
  type: 'aws_cloudfront_origin_access_control',
  label: { pt: 'Origin Access Control', en: 'Origin Access Control' },
  short: 'OAC',
  description: { pt: 'Deixa o CloudFront ler um bucket S3 privado, assinando as requisições.', en: 'Lets CloudFront read a private S3 bucket by signing its requests.' },
  icon: 'key', color: '#8c4fff', lane: 'aws-cdn', group: edge, prefix: 'oac', docs: 'cloudfront_origin_access_control',
  autoName: (b) => slug(b, 64),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[\\w.-]{1,64}$', msg: { pt: 'Até 64 caracteres: letras, números, _ . -.', en: 'Up to 64 characters: letters, digits, _ . -.' } } },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'origin_access_control_origin_type', kind: 'enum', label: { pt: 'Tipo de origem', en: 'Origin type' }, options: ['s3', 'lambda', 'mediastore', 'mediapackagev2'], default: 's3', required: true },
    { attr: 'signing_behavior', kind: 'enum', label: { pt: 'Assinar', en: 'Sign' }, options: ['always', 'never', 'no-override'], default: 'always', required: true },
    { attr: 'signing_protocol', kind: 'enum', label: { pt: 'Protocolo', en: 'Protocol' }, options: ['sigv4'], default: 'sigv4', required: true },
  ],
  outputs: [],
  summary: (v) => `${String(v.origin_access_control_origin_type ?? 's3')} · ${String(v.signing_behavior ?? 'always')}`,
}

/** AWS managed cache and request policies (fixed IDs in every account). */
const CACHE_POLICIES = ['658327ea-f89d-4fab-a63d-7e88639e58f6', '4135ea2d-6df8-44a3-9df3-4b5a84be39ad', 'b2884449-e4de-46a7-ac36-70bc7f1ddd6d']
const REQUEST_POLICIES = ['b689b0a8-53d0-40ab-baf2-68738e2966ac', '216adef6-5c7f-47e4-b989-5492eafa07d3', '88a5eaf4-2fd4-4709-b370-b4c650ea3fcf']
const HEADER_POLICIES = ['67f7725c-6f97-4210-82d7-5512b31e9d03', '5cc3b908-e619-4b99-88e5-2cf7f45965bd']
const METHOD_SETS = ['GET,HEAD', 'GET,HEAD,OPTIONS', 'DELETE,GET,HEAD,OPTIONS,PATCH,POST,PUT']
const methods = (v: Values[string]) => ((v as string[] | undefined) ?? []).map((m) => m.toUpperCase()).sort().join(',')

export const cloudfront: ResourceDef = {
  type: 'aws_cloudfront_distribution',
  label: { pt: 'Distribuição CloudFront', en: 'CloudFront distribution' },
  short: 'CloudFront',
  description: { pt: 'CDN com HTTPS na frente de um bucket S3 (site estático, via OAC) ou de um ALB.', en: 'HTTPS CDN in front of an S3 bucket (static site, through OAC) or an ALB.' },
  icon: 'cdn', color: '#8c4fff', lane: 'aws-cdn', group: edge, prefix: 'cdn', docs: 'cloudfront_distribution',
  autoName: () => null, initValues: (b) => ({ comment: b.replace(/_/g, '-') }), uniqueKey: (v) => ((v.aliases as string[] | undefined) ?? []).join(',') || `#${String(v.comment ?? '')}`,
  fields: [
    { attr: 'enabled', kind: 'bool', label: { pt: 'Ativa', en: 'Enabled' }, required: true, default: true },
    { attr: 'comment', kind: 'string', label: { pt: 'Comentário', en: 'Comment' } },
    { attr: 'aliases', kind: 'list', label: { pt: 'Domínios próprios', en: 'Custom domains' }, help: { pt: 'Exigem um certificado ACM em us-east-1 que os cubra.', en: 'Require an ACM certificate in us-east-1 covering them.' }, placeholder: 'www.example.com', itemPattern: DOMAIN },
    { attr: 'default_root_object', kind: 'string', label: { pt: 'Objeto raiz', en: 'Root object' }, default: 'index.html' },
    { attr: 'price_class', kind: 'enum', label: { pt: 'Locais de borda', en: 'Edge locations' }, help: { pt: 'PriceClass_100: América do Norte e Europa (mais barato).', en: 'PriceClass_100: North America and Europe (cheapest).' }, options: ['PriceClass_100', 'PriceClass_200', 'PriceClass_All'], default: 'PriceClass_100' },
    { attr: 'http_version', kind: 'enum', label: { pt: 'HTTP', en: 'HTTP' }, options: ['http2and3', 'http2', 'http3', 'http1.1'], default: 'http2and3' },
    { attr: 'is_ipv6_enabled', kind: 'bool', label: { pt: 'IPv6', en: 'IPv6' }, default: true },
    { attr: 'origin', kind: 'block', label: { pt: 'Origem', en: 'Origin' }, min: 1, fields: [
      { attr: 'origin_id', kind: 'string', label: { pt: 'ID da origem', en: 'Origin ID' }, required: true, default: 'primary' },
      { attr: 'domain_name', kind: 'string', label: { pt: 'Endereço', en: 'Address' }, required: true, placeholder: 'my-bucket.s3.us-east-1.amazonaws.com', ref: { targets: ['aws_s3_bucket', 'aws_lb'], output: 'bucket_regional_domain_name', byType: { aws_lb: { output: 'dns_name' } } }, autoLink: true },
      refTo('origin_access_control_id', { pt: 'Origin Access Control (S3)', en: 'Origin Access Control (S3)' }, ['aws_cloudfront_origin_access_control'], 'id'),
      { attr: 'origin_path', kind: 'string', label: { pt: 'Caminho na origem', en: 'Origin path' }, placeholder: '/site', advanced: true },
      { attr: 'custom_origin_config', kind: 'block', label: { pt: 'Origem HTTP (ALB, site)', en: 'HTTP origin (ALB, website)' }, max: 1, fields: [
        { attr: 'origin_protocol_policy', kind: 'enum', label: { pt: 'Protocolo até a origem', en: 'Protocol to origin' }, options: ['https-only', 'http-only', 'match-viewer'], default: 'https-only', required: true },
        { attr: 'http_port', kind: 'number', label: { pt: 'Porta HTTP', en: 'HTTP port' }, required: true, default: 80, min: 1, max: 65535, integer: true },
        { attr: 'https_port', kind: 'number', label: { pt: 'Porta HTTPS', en: 'HTTPS port' }, required: true, default: 443, min: 1, max: 65535, integer: true },
        { attr: 'origin_ssl_protocols', kind: 'list', label: { pt: 'TLS', en: 'TLS' }, required: true, default: ['TLSv1.2'], suggestions: ['TLSv1.2', 'TLSv1.1', 'TLSv1', 'SSLv3'] },
      ] },
    ] },
    { attr: 'default_cache_behavior', kind: 'block', label: { pt: 'Comportamento padrão', en: 'Default behavior' }, min: 1, max: 1, fields: [
      { attr: 'target_origin_id', kind: 'string', label: { pt: 'Origem', en: 'Origin' }, required: true, default: 'primary' },
      { attr: 'viewer_protocol_policy', kind: 'enum', label: { pt: 'HTTP do visitante', en: 'Viewer HTTP' }, options: ['redirect-to-https', 'https-only', 'allow-all'], default: 'redirect-to-https', required: true },
      { attr: 'allowed_methods', kind: 'list', label: { pt: 'Métodos aceitos', en: 'Allowed methods' }, required: true, default: ['GET', 'HEAD'], suggestions: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'POST', 'PATCH', 'DELETE'] },
      { attr: 'cached_methods', kind: 'list', label: { pt: 'Métodos em cache', en: 'Cached methods' }, required: true, default: ['GET', 'HEAD'], suggestions: ['GET', 'HEAD', 'OPTIONS'] },
      { attr: 'compress', kind: 'bool', label: { pt: 'Comprimir', en: 'Compress' }, default: true },
      { attr: 'cache_policy_id', kind: 'string', label: { pt: 'Política de cache', en: 'Cache policy' }, help: { pt: '658327ea…: CachingOptimized; 4135ea2d…: CachingDisabled (APIs).', en: '658327ea…: CachingOptimized; 4135ea2d…: CachingDisabled (APIs).' }, default: CACHE_POLICIES[0], suggestions: CACHE_POLICIES },
      { attr: 'origin_request_policy_id', kind: 'string', label: { pt: 'Política de requisição à origem', en: 'Origin request policy' }, help: { pt: 'b689b0a8…: AllViewerExceptHostHeader (ALB, API).', en: 'b689b0a8…: AllViewerExceptHostHeader (ALB, API).' }, suggestions: REQUEST_POLICIES, advanced: true },
      { attr: 'response_headers_policy_id', kind: 'string', label: { pt: 'Cabeçalhos de resposta', en: 'Response headers' }, help: { pt: '67f7725c…: SecurityHeadersPolicy (HSTS, X-Frame-Options…).', en: '67f7725c…: SecurityHeadersPolicy (HSTS, X-Frame-Options…).' }, suggestions: HEADER_POLICIES, advanced: true },
    ] },
    { attr: 'custom_error_response', kind: 'block', label: { pt: 'Página de erro', en: 'Error page' }, help: { pt: 'Para SPA: 403 e 404 → 200 /index.html.', en: 'For an SPA: 403 and 404 → 200 /index.html.' }, max: 10, fields: [
      { attr: 'error_code', kind: 'number', label: { pt: 'Erro da origem', en: 'Origin error' }, required: true, default: 404, min: 400, max: 599, integer: true },
      { attr: 'response_code', kind: 'number', label: { pt: 'Código devolvido', en: 'Returned code' }, default: 200, min: 200, max: 599, integer: true },
      { attr: 'response_page_path', kind: 'string', label: { pt: 'Página', en: 'Page' }, default: '/index.html' },
      { attr: 'error_caching_min_ttl', kind: 'number', label: { pt: 'Cache do erro (s)', en: 'Error cache (s)' }, min: 0, integer: true, advanced: true },
    ] },
    { attr: 'restrictions', kind: 'block', label: { pt: 'Restrição geográfica', en: 'Geo restriction' }, min: 1, max: 1, fields: [
      { attr: 'geo_restriction', kind: 'block', label: { pt: 'Países', en: 'Countries' }, min: 1, max: 1, fields: [
        { attr: 'restriction_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['none', 'whitelist', 'blacklist'], default: 'none', required: true },
        { attr: 'locations', kind: 'list', label: { pt: 'Países (ISO 3166)', en: 'Countries (ISO 3166)' }, placeholder: 'BR, US', itemPattern: { re: '^[A-Z]{2}$', msg: { pt: 'Código de 2 letras, ex.: BR.', en: '2-letter code, e.g. BR.' } } },
      ] },
    ] },
    { attr: 'viewer_certificate', kind: 'block', label: { pt: 'Certificado', en: 'Certificate' }, min: 1, max: 1, fields: [
      { attr: 'cloudfront_default_certificate', kind: 'bool', label: { pt: 'Certificado *.cloudfront.net', en: '*.cloudfront.net certificate' }, default: true },
      { attr: 'acm_certificate_arn', kind: 'string', label: { pt: 'Certificado ACM (us-east-1)', en: 'ACM certificate (us-east-1)' }, help: { pt: 'Prefira a validação do certificado: o CloudFront só aceita certificados emitidos.', en: 'Prefer the certificate validation: CloudFront only accepts issued certificates.' }, ref: { targets: ['aws_acm_certificate_validation', 'aws_acm_certificate'], output: 'certificate_arn', byType: { aws_acm_certificate: { output: 'arn' } } }, pattern: { re: '^arn:aws[a-z-]*:acm:us-east-1:\\d{12}:certificate/\\S+$', msg: { pt: 'ARN de certificado ACM em us-east-1.', en: 'ACM certificate ARN in us-east-1.' } } },
      { attr: 'ssl_support_method', kind: 'enum', label: { pt: 'Método TLS', en: 'TLS method' }, options: ['sni-only', 'vip', 'static-ip'] },
      { attr: 'minimum_protocol_version', kind: 'enum', label: { pt: 'TLS mínimo', en: 'Minimum TLS' }, options: ['TLSv1.2_2021', 'TLSv1.2_2019', 'TLSv1.2_2018', 'TLSv1.1_2016', 'TLSv1_2016', 'TLSv1'] },
    ] },
    { attr: 'web_acl_id', kind: 'string', label: { pt: 'Web ACL (WAF)', en: 'Web ACL (WAF)' }, placeholder: 'arn:aws:wafv2:us-east-1:…', advanced: true },
    { attr: 'wait_for_deployment', kind: 'bool', label: { pt: 'Esperar a propagação', en: 'Wait for deployment' }, help: { pt: 'Desligado, o apply termina antes da propagação (minutos).', en: 'Off, apply returns before propagation (minutes).' }, advanced: true },
    tagsField,
  ],
  outputs: [
    { name: 'domain_name', expr: 'domain_name', description: { pt: 'Domínio *.cloudfront.net', en: '*.cloudfront.net domain' } },
    { name: 'distribution_id', expr: 'id', description: { pt: 'ID da distribuição (para invalidações)', en: 'Distribution ID (for invalidations)' } },
  ],
  summary: (v) => `${((v.aliases as string[] | undefined) ?? [])[0] ?? 'cloudfront.net'} · ${String(v.price_class ?? 'PriceClass_All').replace('PriceClass_', '')}`,
  validate: (v, ctx) => {
    const out: Out = []
    const origins = (v.origin as BlockItem[] | undefined) ?? []
    const ids = origins.map((o) => o.origin_id)
    if (new Set(ids).size !== ids.length) out.push({ severity: 'error', path: 'origin', msg: { pt: 'IDs de origem repetidos.', en: 'Duplicate origin IDs.' } })
    const dcb = first(v.default_cache_behavior)
    if (dcb && !ids.includes(dcb.target_origin_id)) out.push({ severity: 'error', path: 'default_cache_behavior.0.target_origin_id', msg: { pt: `Nenhuma origem com o ID "${String(dcb.target_origin_id ?? '')}".`, en: `No origin with ID "${String(dcb.target_origin_id ?? '')}".` } })
    if (dcb && !dcb.cache_policy_id) out.push({ severity: 'error', path: 'default_cache_behavior.0.cache_policy_id', msg: { pt: 'Informe uma política de cache (ex.: CachingOptimized).', en: 'Set a cache policy (e.g. CachingOptimized).' } })
    if (dcb?.viewer_protocol_policy === 'allow-all') out.push({ severity: 'warning', path: 'default_cache_behavior.0.viewer_protocol_policy', msg: { pt: 'Aceita HTTP sem criptografia; prefira redirect-to-https.', en: 'Accepts unencrypted HTTP; prefer redirect-to-https.' } })
    if (dcb && !METHOD_SETS.includes(methods(dcb.allowed_methods))) out.push({ severity: 'error', path: 'default_cache_behavior.0.allowed_methods', msg: { pt: 'Use GET, HEAD; GET, HEAD, OPTIONS; ou todos os 7 métodos.', en: 'Use GET, HEAD; GET, HEAD, OPTIONS; or all 7 methods.' } })
    if (dcb && !['GET,HEAD', 'GET,HEAD,OPTIONS'].includes(methods(dcb.cached_methods))) out.push({ severity: 'error', path: 'default_cache_behavior.0.cached_methods', msg: { pt: 'Em cache: GET, HEAD ou GET, HEAD, OPTIONS.', en: 'Cached: GET, HEAD or GET, HEAD, OPTIONS.' } })
    if (dcb && ((dcb.cached_methods as string[] | undefined) ?? []).some((m) => !((dcb.allowed_methods as string[] | undefined) ?? []).includes(m))) out.push({ severity: 'error', path: 'default_cache_behavior.0.cached_methods', msg: { pt: 'Métodos em cache precisam estar entre os aceitos.', en: 'Cached methods must be among the allowed ones.' } })
    origins.forEach((o, i) => {
      const target = find(ctx, o.domain_name)
      const custom = first(o.custom_origin_config)
      if (target?.type === 'aws_s3_bucket' && !o.origin_access_control_id) out.push({ severity: 'warning', path: `origin.${i}.origin_access_control_id`, msg: { pt: 'Sem Origin Access Control o bucket precisaria ser público.', en: 'Without Origin Access Control the bucket would have to be public.' } })
      if (target?.type === 'aws_s3_bucket' && custom) out.push({ severity: 'error', path: `origin.${i}.custom_origin_config`, msg: { pt: 'Origem S3 (REST) não usa configuração HTTP; use OAC.', en: 'An S3 (REST) origin takes no HTTP settings; use OAC.' } })
      if (target?.type === 'aws_lb' && !custom) out.push({ severity: 'error', path: `origin.${i}.custom_origin_config`, msg: { pt: 'Origem ALB precisa da configuração HTTP.', en: 'An ALB origin needs the HTTP settings.' } })
      if (target?.type === 'aws_lb' && o.origin_access_control_id) out.push({ severity: 'error', path: `origin.${i}.origin_access_control_id`, msg: { pt: 'OAC é para S3, não para ALB.', en: 'OAC is for S3, not for an ALB.' } })
      if (custom?.origin_protocol_policy === 'http-only') out.push({ severity: 'warning', path: `origin.${i}.custom_origin_config.0.origin_protocol_policy`, msg: { pt: 'Tráfego até a origem sem criptografia.', en: 'Traffic to the origin is unencrypted.' } })
      if (target?.type === 'aws_s3_bucket') {
        const policy = ctx.resources.find((r) => r.type === 'aws_s3_bucket_policy' && isRef(r.values.bucket) && r.values.bucket.$ref === target.id)
        const sse = ctx.resources.find((r) => r.type === 'aws_s3_bucket_server_side_encryption_configuration' && isRef(r.values.bucket) && r.values.bucket.$ref === target.id)
        const enc = first(first(sse?.values.rule)?.apply_server_side_encryption_by_default)
        if (String(enc?.sse_algorithm ?? '').startsWith('aws:kms')) out.push(enc?.kms_master_key_id
          ? { severity: 'warning', path: `origin.${i}.domain_name`, msg: { pt: 'Objetos com SSE-KMS: a política da chave precisa deixar cloudfront.amazonaws.com usar kms:Decrypt.', en: 'SSE-KMS objects: the key policy must let cloudfront.amazonaws.com use kms:Decrypt.' } }
          : { severity: 'error', path: `origin.${i}.domain_name`, msg: { pt: 'O CloudFront não decifra objetos com a chave aws/s3; use AES256 ou uma chave KMS própria.', en: 'CloudFront cannot decrypt objects under the aws/s3 key; use AES256 or your own KMS key.' } })
        if (o.origin_access_control_id && !policy) out.push({ severity: 'warning', path: `origin.${i}.domain_name`, msg: { pt: `Crie uma política no bucket ${target.name} apontando para esta distribuição; sem ela o CloudFront recebe 403.`, en: `Create a bucket policy on ${target.name} pointing at this distribution; without it CloudFront gets 403.` } })
      }
    })
    const cert = first(v.viewer_certificate)
    const aliases = (v.aliases as string[] | undefined) ?? []
    const hasAcm = !!cert?.acm_certificate_arn
    if (hasAcm && cert?.cloudfront_default_certificate === true) out.push({ severity: 'error', path: 'viewer_certificate.0.cloudfront_default_certificate', msg: { pt: 'Com certificado ACM desligue o certificado *.cloudfront.net.', en: 'With an ACM certificate turn off the *.cloudfront.net certificate.' } })
    if (hasAcm && !cert?.ssl_support_method) out.push({ severity: 'error', path: 'viewer_certificate.0.ssl_support_method', msg: { pt: 'Certificado ACM exige o método TLS (sni-only).', en: 'An ACM certificate requires the TLS method (sni-only).' } })
    if (hasAcm && cert?.minimum_protocol_version && cert.minimum_protocol_version !== 'TLSv1.2_2021') out.push({ severity: 'warning', path: 'viewer_certificate.0.minimum_protocol_version', msg: { pt: 'Prefira TLSv1.2_2021.', en: 'Prefer TLSv1.2_2021.' } })
    if (!hasAcm && (cert?.ssl_support_method || cert?.minimum_protocol_version)) out.push({ severity: 'error', path: 'viewer_certificate.0.ssl_support_method', msg: { pt: 'Método e TLS mínimo só com certificado ACM.', en: 'Method and minimum TLS only with an ACM certificate.' } })
    if (aliases.length && !hasAcm) out.push({ severity: 'error', path: 'aliases', msg: { pt: 'Domínios próprios precisam de um certificado ACM.', en: 'Custom domains need an ACM certificate.' } })
    const certRes = find(ctx, cert?.acm_certificate_arn)
    const acm = certRes?.type === 'aws_acm_certificate_validation' ? find(ctx, certRes.values.certificate_arn) : certRes
    if (acm) {
      const names = [acm.values.domain_name, ...((acm.values.subject_alternative_names as string[] | undefined) ?? [])].map(fqdn)
      const covers = (d: string) => names.includes(d) || names.includes(`*.${d.split('.').slice(1).join('.')}`)
      for (const a of aliases) if (!covers(fqdn(a))) out.push({ severity: 'error', path: 'aliases', msg: { pt: `O certificado ${acm.name} não cobre ${a}.`, en: `Certificate ${acm.name} does not cover ${a}.` } })
    }
    if (certRes?.type === 'aws_acm_certificate') out.push({ severity: 'warning', path: 'viewer_certificate.0.acm_certificate_arn', msg: { pt: 'Use a validação do certificado (aws_acm_certificate_validation) para esperar a emissão.', en: 'Use the certificate validation (aws_acm_certificate_validation) to wait for issuance.' } })
    return out
  },
}

