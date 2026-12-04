import { isRef, isRefList, type BlockItem, type ResourceDef, type ResourceLike, type StringField, type Values } from '../types'
import { find, type Out, policyIssues, refTo, tagsField } from './common'

const integration = 'aws-integration'

const first = (v: Values[string]) => (v as BlockItem[] | undefined)?.[0]
const json = (attr: string, label: StringField['label'], o: Partial<StringField> = {}): StringField => ({ attr, kind: 'string', label, multiline: true, ...o })
const dash = (b: string, max: number) => b.replace(/_/g, '-').replace(/[^A-Za-z0-9-]/g, '-').slice(0, max).replace(/-+$/, '')
const same = (a: Values[string], b: Values[string]) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const refId = (v: Values[string]) => (isRef(v) ? v.$ref : undefined)
const roleArn = (attr: string, label: StringField['label']): StringField => refTo(attr, label, ['aws_iam_role'], 'arn', { autoLink: false, pattern: { re: '^arn:aws[a-z-]*:iam::\\d{12}:role/\\S+$', msg: { pt: 'ARN de papel do IAM.', en: 'IAM role ARN.' } } })
const kmsKey = (attr: string, label: StringField['label']): StringField => refTo(attr, label, ['aws_kms_key'], 'arn', { autoLink: false, advanced: true })
const ARN = { re: '^arn:aws[a-z-]*:\\S+$', msg: { pt: 'ARN, ex.: arn:aws:…', en: 'ARN, e.g. arn:aws:…' } }

function jsonIssue(path: string, v: Values[string]): Out {
  if (typeof v !== 'string' || !v.trim()) return []
  try { JSON.parse(v); return [] } catch { return [{ severity: 'error', path, msg: { pt: 'JSON inválido.', en: 'Invalid JSON.' } }] }
}

/** Whether a Lambda permission in the module lets `principal` invoke the function (null: the function is not in the module). */
export function lambdaAllows(resources: ResourceLike[], fn: Values[string], principal: string, source?: string): boolean | null {
  const id = refId(fn)
  if (!id || resources.find((r) => r.id === id)?.type !== 'aws_lambda_function') return null
  return resources.some((r) => r.type === 'aws_lambda_permission' && refId(r.values.function_name) === id && r.values.principal === principal && (!source || !r.values.source_arn || refId(r.values.source_arn) === source))
}
const permissionIssue = (path: string, ctx: { self: ResourceLike; resources: ResourceLike[] }, fn: Values[string], principal: string, source = ctx.self.id): Out => {
  const f = find(ctx, fn)
  return lambdaAllows(ctx.resources, fn, principal, source) === false
    ? [{ severity: 'warning', path, msg: { pt: `Falta uma permissão Lambda (aws_lambda_permission) para ${principal} invocar ${f?.name}.`, en: `Missing a Lambda permission (aws_lambda_permission) for ${principal} to invoke ${f?.name}.` } }]
    : []
}

// ------------------------------------------------------------------ SQS and SNS

const QUEUE_NAME = { re: '^[A-Za-z0-9_-]{1,80}(\\.fifo)?$', msg: { pt: 'Até 80 caracteres: letras, números, _ e - (FIFO termina em .fifo).', en: 'Up to 80 characters: letters, digits, _ and - (FIFO ends in .fifo).' } }

/** Redrive policy sending messages that failed `maxReceiveCount` times to the dead-letter queue. */
const redrive = (dlq: ResourceLike) => JSON.stringify({ deadLetterTargetArn: `{${dlq.id}.arn}`, maxReceiveCount: 5 })

export const sqsQueue: ResourceDef = {
  type: 'aws_sqs_queue',
  label: { pt: 'Fila SQS', en: 'SQS queue' },
  short: 'SQS',
  description: { pt: 'Fila de mensagens para desacoplar serviços, com fila de mensagens mortas (DLQ) e criptografia.', en: 'Message queue to decouple services, with a dead-letter queue (DLQ) and encryption.' },
  icon: 'queue', color: '#e7157b', lane: 'aws-queue', group: integration, prefix: 'queue', docs: 'sqs_queue',
  autoName: (b) => dash(b, 80),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: QUEUE_NAME },
    { attr: 'fifo_queue', kind: 'bool', label: { pt: 'FIFO (ordem garantida, sem duplicatas)', en: 'FIFO (ordered, no duplicates)' }, default: false },
    { attr: 'content_based_deduplication', kind: 'bool', label: { pt: 'Deduplicar pelo conteúdo (FIFO)', en: 'Content-based deduplication (FIFO)' }, advanced: true },
    { attr: 'visibility_timeout_seconds', kind: 'number', label: { pt: 'Tempo de visibilidade (s)', en: 'Visibility timeout (s)' }, help: { pt: 'Pelo menos o tempo de processamento (6× o timeout de uma Lambda consumidora).', en: 'At least the processing time (6× the timeout of a consuming Lambda).' }, default: 30, min: 0, max: 43200, integer: true },
    { attr: 'message_retention_seconds', kind: 'number', label: { pt: 'Retenção (s)', en: 'Retention (s)' }, help: { pt: '345600 = 4 dias; máximo 14 dias.', en: '345600 = 4 days; up to 14 days.' }, default: 345600, min: 60, max: 1209600, integer: true },
    { attr: 'receive_wait_time_seconds', kind: 'number', label: { pt: 'Long polling (s)', en: 'Long polling (s)' }, help: { pt: '20 reduz chamadas vazias (e custo).', en: '20 cuts empty receives (and cost).' }, default: 20, min: 0, max: 20, integer: true },
    { attr: 'delay_seconds', kind: 'number', label: { pt: 'Atraso de entrega (s)', en: 'Delivery delay (s)' }, min: 0, max: 900, integer: true, advanced: true },
    json('redrive_policy', { pt: 'Fila de mensagens mortas (DLQ)', en: 'Dead-letter queue (DLQ)' }, {
      help: { pt: 'Outra fila deste módulo (após 5 tentativas) ou JSON {"deadLetterTargetArn": …, "maxReceiveCount": …}.', en: 'Another queue of this module (after 5 attempts) or JSON {"deadLetterTargetArn": …, "maxReceiveCount": …}.' },
      ref: { targets: ['aws_sqs_queue'], output: 'arn', byType: { aws_sqs_queue: { output: 'arn', build: redrive } } },
    }),
    { attr: 'sqs_managed_sse_enabled', kind: 'bool', label: { pt: 'Criptografia gerenciada pelo SQS', en: 'SQS-managed encryption' }, default: true },
    kmsKey('kms_master_key_id', { pt: 'Chave KMS (no lugar da do SQS)', en: 'KMS key (instead of the SQS one)' }),
    json('policy', { pt: 'Política da fila (JSON)', en: 'Queue policy (JSON)' }, { help: { pt: 'Para SNS → SQS use o recurso "Política da fila".', en: 'For SNS → SQS use the "Queue policy" resource.' }, advanced: true }),
    tagsField,
  ],
  outputs: [
    { name: 'url', expr: 'url', description: { pt: 'URL da fila', en: 'Queue URL' } },
    { name: 'arn', expr: 'arn', description: { pt: 'ARN da fila', en: 'Queue ARN' } },
  ],
  summary: (v) => `${v.fifo_queue === true ? 'FIFO' : 'standard'}${v.redrive_policy ? ' · DLQ' : ''}`,
  validate: (v, ctx) => {
    const out: Out = [...jsonIssue('redrive_policy', v.redrive_policy), ...(typeof v.policy === 'string' && v.policy.trim() ? policyIssues('policy', v.policy) : [])]
    const fifoName = typeof v.name === 'string' && v.name.endsWith('.fifo')
    if (v.fifo_queue === true && !fifoName) out.push({ severity: 'error', path: 'name', msg: { pt: 'Filas FIFO terminam em .fifo.', en: 'FIFO queues end in .fifo.' } })
    if (v.fifo_queue !== true && fifoName) out.push({ severity: 'error', path: 'fifo_queue', msg: { pt: 'Nome .fifo exige fila FIFO.', en: 'A .fifo name requires a FIFO queue.' } })
    if (v.content_based_deduplication === true && v.fifo_queue !== true) out.push({ severity: 'error', path: 'content_based_deduplication', msg: { pt: 'Só para filas FIFO.', en: 'Only for FIFO queues.' } })
    if (v.kms_master_key_id && v.sqs_managed_sse_enabled === true) out.push({ severity: 'error', path: 'sqs_managed_sse_enabled', msg: { pt: 'Use a criptografia do SQS ou uma chave KMS, não as duas.', en: 'Use SQS encryption or a KMS key, not both.' } })
    if (!v.kms_master_key_id && v.sqs_managed_sse_enabled === false) out.push({ severity: 'warning', path: 'sqs_managed_sse_enabled', msg: { pt: 'Mensagens sem criptografia em repouso.', en: 'Messages not encrypted at rest.' } })
    const dlq = find(ctx, v.redrive_policy)
    if (dlq?.id === ctx.self.id) out.push({ severity: 'error', path: 'redrive_policy', msg: { pt: 'A fila não pode ser a própria DLQ.', en: 'A queue cannot be its own DLQ.' } })
    else if (dlq && (dlq.values.fifo_queue === true) !== (v.fifo_queue === true)) out.push({ severity: 'error', path: 'redrive_policy', msg: { pt: 'Fila e DLQ precisam ser do mesmo tipo (FIFO ou padrão).', en: 'Queue and DLQ must be the same type (FIFO or standard).' } })
    else if (dlq && Number(dlq.values.message_retention_seconds ?? 345600) <= Number(v.message_retention_seconds ?? 345600)) out.push({ severity: 'warning', path: 'redrive_policy', msg: { pt: 'A DLQ deve reter mensagens por mais tempo que a fila de origem.', en: 'The DLQ should keep messages longer than the source queue.' } })
    return out
  },
}

/** Lets an SNS topic deliver to the queue of an SNS → SQS subscription. */
function snsToQueue(sub: ResourceLike, resources: ResourceLike[]): string | null {
  const q = resources.find((r) => r.id === refId(sub.values.endpoint))
  const topic = sub.values.topic_arn
  if (q?.type !== 'aws_sqs_queue' || !topic) return null
  const source = isRef(topic) ? `{${topic.$ref}.arn}` : String(topic)
  return JSON.stringify({ Version: '2012-10-17', Statement: [{ Sid: 'AllowSnsDelivery', Effect: 'Allow', Principal: { Service: 'sns.amazonaws.com' }, Action: 'sqs:SendMessage', Resource: `{${q.id}.arn}`, Condition: { ArnEquals: { 'aws:SourceArn': source } } }] })
}

export const sqsQueuePolicy: ResourceDef = {
  type: 'aws_sqs_queue_policy',
  label: { pt: 'Política da fila', en: 'Queue policy' },
  short: 'Queue policy',
  description: { pt: 'Quem pode enviar para a fila. Aponte para uma assinatura SNS → SQS para gerar a permissão do tópico.', en: 'Who can send to the queue. Point it at an SNS → SQS subscription to build the topic permission.' },
  icon: 'policy', color: '#c7135f', lane: 'aws-queue', group: integration, prefix: 'queue_policy', docs: 'sqs_queue_policy',
  autoName: () => null, uniqueKey: (v) => JSON.stringify(v.queue_url ?? ''),
  fields: [
    refTo('queue_url', { pt: 'Fila', en: 'Queue' }, ['aws_sqs_queue'], 'id', { required: true, placeholder: 'https://sqs.us-east-1.amazonaws.com/123456789012/queue' }),
    json('policy', { pt: 'Documento (JSON)', en: 'Document (JSON)' }, {
      help: { pt: 'JSON, ou uma assinatura SNS → SQS deste módulo.', en: 'JSON, or an SNS → SQS subscription of this module.' },
      required: true,
      ref: { targets: ['aws_sns_topic_subscription'], output: 'arn', byType: { aws_sns_topic_subscription: { output: 'arn', build: snsToQueue } } },
    }),
  ],
  outputs: [],
  summary: (v) => (isRef(v.policy) ? 'SNS delivery' : 'custom'),
  validate: (v, ctx) => {
    const out = typeof v.policy === 'string' ? policyIssues('policy', v.policy) : []
    const sub = find(ctx, v.policy)
    if (sub && !snsToQueue(sub, ctx.resources)) out.push({ severity: 'error', path: 'policy', msg: { pt: `A assinatura ${sub.name} não entrega a uma fila deste módulo.`, en: `Subscription ${sub.name} does not deliver to a queue of this module.` } })
    else if (sub && refId(sub.values.endpoint) !== refId(v.queue_url)) out.push({ severity: 'error', path: 'queue_url', msg: { pt: 'A assinatura entrega a outra fila.', en: 'The subscription delivers to a different queue.' } })
    return out
  },
}

export const snsTopic: ResourceDef = {
  type: 'aws_sns_topic',
  label: { pt: 'Tópico SNS', en: 'SNS topic' },
  short: 'SNS',
  description: { pt: 'Publica uma mensagem para muitos assinantes: filas, Lambdas, e-mail, HTTP. Destino comum de alarmes.', en: 'Publishes one message to many subscribers: queues, Lambdas, email, HTTP. A common alarm target.' },
  icon: 'topic', color: '#e7157b', lane: 'aws-queue', group: integration, prefix: 'topic', docs: 'sns_topic',
  autoName: (b) => dash(b, 256),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[A-Za-z0-9_-]{1,256}(\\.fifo)?$', msg: { pt: 'Letras, números, _ e - (FIFO termina em .fifo).', en: 'Letters, digits, _ and - (FIFO ends in .fifo).' } } },
    { attr: 'display_name', kind: 'string', label: { pt: 'Nome exibido (SMS, e-mail)', en: 'Display name (SMS, email)' } },
    { attr: 'fifo_topic', kind: 'bool', label: { pt: 'FIFO', en: 'FIFO' }, advanced: true },
    kmsKey('kms_master_key_id', { pt: 'Chave KMS', en: 'KMS key' }),
    json('policy', { pt: 'Política do tópico (JSON)', en: 'Topic policy (JSON)' }, { help: { pt: 'Necessária para EventBridge, S3 ou CloudWatch de outra conta publicarem.', en: 'Needed for EventBridge, S3 or another account’s CloudWatch to publish.' }, advanced: true }),
    tagsField,
  ],
  outputs: [{ name: 'arn', expr: 'arn', description: { pt: 'ARN do tópico', en: 'Topic ARN' } }],
  summary: (v) => `${v.fifo_topic === true ? 'FIFO' : 'standard'} · ${v.kms_master_key_id ? 'KMS' : 'no KMS'}`,
  validate: (v) => {
    const out: Out = typeof v.policy === 'string' && v.policy.trim() ? policyIssues('policy', v.policy) : []
    const fifoName = typeof v.name === 'string' && v.name.endsWith('.fifo')
    if ((v.fifo_topic === true) !== fifoName) out.push({ severity: 'error', path: 'name', msg: { pt: 'Tópicos FIFO (e só eles) terminam em .fifo.', en: 'FIFO topics (and only them) end in .fifo.' } })
    return out
  },
}

const ENDPOINT_TYPE: Record<string, string> = { sqs: 'aws_sqs_queue', lambda: 'aws_lambda_function' }

export const snsSubscription: ResourceDef = {
  type: 'aws_sns_topic_subscription',
  label: { pt: 'Assinatura SNS', en: 'SNS subscription' },
  short: 'Subscription',
  description: { pt: 'Entrega as mensagens do tópico a uma fila, Lambda, e-mail ou URL.', en: 'Delivers topic messages to a queue, Lambda, email or URL.' },
  icon: 'subscription', color: '#c7135f', lane: 'aws-event', group: integration, prefix: 'subscription', docs: 'sns_topic_subscription',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.topic_arn ?? '')}|${String(v.protocol ?? '')}|${JSON.stringify(v.endpoint ?? '')}`,
  fields: [
    refTo('topic_arn', { pt: 'Tópico', en: 'Topic' }, ['aws_sns_topic'], 'arn', { required: true, pattern: ARN }),
    { attr: 'protocol', kind: 'enum', label: { pt: 'Protocolo', en: 'Protocol' }, options: ['sqs', 'lambda', 'email', 'email-json', 'https', 'http', 'sms'], default: 'sqs', required: true },
    { attr: 'endpoint', kind: 'string', label: { pt: 'Destino', en: 'Endpoint' }, help: { pt: 'Fila ou Lambda deste módulo, ARN, e-mail, URL ou telefone.', en: 'A queue or Lambda of this module, an ARN, email, URL or phone.' }, required: true, ref: { targets: ['aws_sqs_queue', 'aws_lambda_function'], output: 'arn' }, autoLink: true },
    { attr: 'raw_message_delivery', kind: 'bool', label: { pt: 'Mensagem crua (sem envelope SNS)', en: 'Raw message (no SNS envelope)' }, advanced: true },
    json('filter_policy', { pt: 'Filtro (JSON)', en: 'Filter (JSON)' }, { placeholder: '{"event": ["order_created"]}', advanced: true }),
    { attr: 'filter_policy_scope', kind: 'enum', label: { pt: 'Filtrar por', en: 'Filter on' }, options: ['MessageAttributes', 'MessageBody'], advanced: true },
  ],
  outputs: [],
  summary: (v) => String(v.protocol ?? 'sqs'),
  validate: (v, ctx) => {
    const out: Out = jsonIssue('filter_policy', v.filter_policy)
    const proto = String(v.protocol ?? '')
    const target = find(ctx, v.endpoint)
    if (target && ENDPOINT_TYPE[proto] !== target.type) out.push({ severity: 'error', path: 'endpoint', msg: { pt: `Protocolo ${proto} não entrega a ${target.type}.`, en: `Protocol ${proto} does not deliver to ${target.type}.` } })
    if (typeof v.endpoint === 'string' && v.endpoint) {
      if ((proto === 'email' || proto === 'email-json') && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.endpoint)) out.push({ severity: 'error', path: 'endpoint', msg: { pt: 'Informe um e-mail.', en: 'Enter an email address.' } })
      if ((proto === 'http' || proto === 'https') && !v.endpoint.startsWith(`${proto}://`)) out.push({ severity: 'error', path: 'endpoint', msg: { pt: `A URL começa com ${proto}://.`, en: `The URL starts with ${proto}://.` } })
      if ((proto === 'sqs' || proto === 'lambda') && !v.endpoint.startsWith('arn:')) out.push({ severity: 'error', path: 'endpoint', msg: { pt: 'Informe o ARN.', en: 'Enter the ARN.' } })
    }
    if (proto === 'email' || proto === 'email-json') out.push({ severity: 'warning', path: 'protocol', msg: { pt: 'O destinatário precisa confirmar por e-mail; até lá o Terraform mostra a assinatura como pendente.', en: 'The recipient must confirm by email; until then Terraform shows the subscription as pending.' } })
    if (proto === 'http') out.push({ severity: 'warning', path: 'protocol', msg: { pt: 'Entrega sem criptografia; use https.', en: 'Unencrypted delivery; use https.' } })
    if (v.raw_message_delivery === true && !['sqs', 'http', 'https'].includes(proto)) out.push({ severity: 'error', path: 'raw_message_delivery', msg: { pt: 'Mensagem crua só para sqs, http e https.', en: 'Raw delivery only for sqs, http and https.' } })
    if (proto === 'lambda') out.push(...permissionIssue('endpoint', ctx, v.endpoint, 'sns.amazonaws.com', refId(v.topic_arn)))
    if (proto === 'sqs' && target?.type === 'aws_sqs_queue' && !ctx.resources.some((r) => r.type === 'aws_sqs_queue_policy' && refId(r.values.queue_url) === target.id) && !target.values.policy) out.push({ severity: 'warning', path: 'endpoint', msg: { pt: `A fila ${target.name} precisa de uma política deixando o tópico enviar (aws_sqs_queue_policy apontando para esta assinatura).`, en: `Queue ${target.name} needs a policy letting the topic send (aws_sqs_queue_policy pointing at this subscription).` } })
    const topic = find(ctx, v.topic_arn)
    if (topic && target?.type === 'aws_sqs_queue' && (topic.values.fifo_topic === true) && target.values.fifo_queue !== true) out.push({ severity: 'error', path: 'endpoint', msg: { pt: 'Tópico FIFO só entrega a filas FIFO.', en: 'A FIFO topic only delivers to FIFO queues.' } })
    return out
  },
}

// ------------------------------------------------------------------ EventBridge and CloudWatch alarms

export const eventRule: ResourceDef = {
  type: 'aws_cloudwatch_event_rule',
  label: { pt: 'Regra EventBridge', en: 'EventBridge rule' },
  short: 'Event rule',
  description: { pt: 'Agendamento (cron/rate) ou padrão de eventos da AWS que dispara Lambdas, filas, tópicos e tarefas ECS.', en: 'A schedule (cron/rate) or an AWS event pattern that triggers Lambdas, queues, topics and ECS tasks.' },
  icon: 'event', color: '#e7157b', lane: 'aws-event', group: integration, prefix: 'rule', docs: 'cloudwatch_event_rule',
  autoName: (b) => dash(b, 64),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, pattern: { re: '^[\\w.-]{1,64}$', msg: { pt: 'Até 64 caracteres: letras, números, _ . -.', en: 'Up to 64 characters: letters, digits, _ . -.' } } },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'schedule_expression', kind: 'string', label: { pt: 'Agendamento', en: 'Schedule' }, help: { pt: 'Horários em UTC.', en: 'Times in UTC.' }, default: 'rate(1 hour)', suggestions: ['rate(5 minutes)', 'rate(1 hour)', 'rate(1 day)', 'cron(0 3 * * ? *)', 'cron(0 12 ? * MON-FRI *)'] },
    json('event_pattern', { pt: 'Padrão de eventos (JSON)', en: 'Event pattern (JSON)' }, { placeholder: '{\n  "source": ["aws.ec2"],\n  "detail-type": ["EC2 Instance State-change Notification"]\n}' }),
    { attr: 'state', kind: 'enum', label: { pt: 'Estado', en: 'State' }, options: ['ENABLED', 'DISABLED', 'ENABLED_WITH_ALL_CLOUDTRAIL_MANAGEMENT_EVENTS'], default: 'ENABLED' },
    { attr: 'event_bus_name', kind: 'string', label: { pt: 'Barramento', en: 'Event bus' }, placeholder: 'default', advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'arn', expr: 'arn', description: { pt: 'ARN da regra', en: 'Rule ARN' } }],
  summary: (v) => (v.schedule_expression ? String(v.schedule_expression) : v.event_pattern ? 'event pattern' : '—'),
  validate: (v, ctx) => {
    const out: Out = jsonIssue('event_pattern', v.event_pattern)
    const sched = typeof v.schedule_expression === 'string' && v.schedule_expression ? v.schedule_expression : ''
    if (!sched && !v.event_pattern) out.push({ severity: 'error', path: 'schedule_expression', msg: { pt: 'Informe um agendamento ou um padrão de eventos.', en: 'Set a schedule or an event pattern.' } })
    if (sched && !/^(rate\(\d+ (minute|minutes|hour|hours|day|days)\)|cron\(\S+ \S+ \S+ \S+ \S+ \S+\))$/.test(sched)) out.push({ severity: 'error', path: 'schedule_expression', msg: { pt: 'Use rate(5 minutes) ou cron(min hora dia mês dia-da-semana ano).', en: 'Use rate(5 minutes) or cron(min hour day month weekday year).' } })
    if (/^rate\(1 (minutes|hours|days)\)$|^rate\((?!1 )\d+ (minute|hour|day)\)$/.test(sched)) out.push({ severity: 'error', path: 'schedule_expression', msg: { pt: 'Singular só com 1: rate(1 hour), rate(2 hours).', en: 'Singular only with 1: rate(1 hour), rate(2 hours).' } })
    if (sched && v.event_bus_name && v.event_bus_name !== 'default') out.push({ severity: 'error', path: 'schedule_expression', msg: { pt: 'Agendamentos só no barramento default.', en: 'Schedules only on the default bus.' } })
    if (!ctx.resources.some((r) => r.type === 'aws_cloudwatch_event_target' && refId(r.values.rule) === ctx.self.id)) out.push({ severity: 'warning', path: 'name', msg: { pt: 'Regra sem alvo (aws_cloudwatch_event_target) não faz nada.', en: 'A rule without a target (aws_cloudwatch_event_target) does nothing.' } })
    return out
  },
}

export const eventTarget: ResourceDef = {
  type: 'aws_cloudwatch_event_target',
  label: { pt: 'Alvo da regra EventBridge', en: 'EventBridge rule target' },
  short: 'Event target',
  description: { pt: 'O que a regra dispara: Lambda, fila SQS, tópico SNS ou grupo de logs.', en: 'What the rule triggers: a Lambda, SQS queue, SNS topic or log group.' },
  icon: 'workflow', color: '#c7135f', lane: 'aws-event', group: integration, prefix: 'target', docs: 'cloudwatch_event_target',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.rule ?? '')}|${JSON.stringify(v.arn ?? '')}`,
  fields: [
    refTo('rule', { pt: 'Regra', en: 'Rule' }, ['aws_cloudwatch_event_rule'], 'name', { required: true }),
    { attr: 'arn', kind: 'string', label: { pt: 'Alvo', en: 'Target' }, required: true, ref: { targets: ['aws_lambda_function', 'aws_sqs_queue', 'aws_sns_topic', 'aws_cloudwatch_log_group'], output: 'arn' }, autoLink: true, pattern: ARN },
    json('input', { pt: 'Entrada fixa (JSON)', en: 'Fixed input (JSON)' }, { help: { pt: 'Substitui o evento original.', en: 'Replaces the original event.' }, advanced: true }),
    roleArn('role_arn', { pt: 'Papel (ECS, Step Functions, Kinesis)', en: 'Role (ECS, Step Functions, Kinesis)' }),
    { attr: 'retry_policy', kind: 'block', label: { pt: 'Novas tentativas', en: 'Retries' }, max: 1, advanced: true, fields: [
      { attr: 'maximum_retry_attempts', kind: 'number', label: { pt: 'Tentativas', en: 'Attempts' }, default: 3, min: 0, max: 185, integer: true },
      { attr: 'maximum_event_age_in_seconds', kind: 'number', label: { pt: 'Idade máxima (s)', en: 'Max age (s)' }, default: 3600, min: 60, max: 86400, integer: true },
    ] },
    { attr: 'dead_letter_config', kind: 'block', label: { pt: 'Fila de falhas (DLQ)', en: 'Failure queue (DLQ)' }, max: 1, advanced: true, fields: [refTo('arn', { pt: 'Fila', en: 'Queue' }, ['aws_sqs_queue'], 'arn', { autoLink: false })] },
  ],
  outputs: [],
  summary: (v) => (isRef(v.arn) ? 'module target' : String(v.arn ?? '—').split(':')[2] ?? '—'),
  validate: (v, ctx) => {
    const out: Out = jsonIssue('input', v.input)
    const target = find(ctx, v.arn)
    if (target?.type === 'aws_lambda_function') out.push(...permissionIssue('arn', ctx, v.arn, 'events.amazonaws.com', refId(v.rule)))
    if ((target?.type === 'aws_sqs_queue' || target?.type === 'aws_sns_topic') && !target.values.policy && !ctx.resources.some((r) => r.type === 'aws_sqs_queue_policy' && refId(r.values.queue_url) === target.id)) out.push({ severity: 'warning', path: 'arn', msg: { pt: `${target.name} precisa de uma política permitindo events.amazonaws.com enviar.`, en: `${target.name} needs a policy allowing events.amazonaws.com to send.` } })
    if (target?.type === 'aws_sqs_queue' && target.values.fifo_queue === true) out.push({ severity: 'error', path: 'arn', msg: { pt: 'Filas FIFO exigem message_group_id (sqs_target), não suportado aqui; use uma fila padrão.', en: 'FIFO queues need message_group_id (sqs_target), not supported here; use a standard queue.' } })
    return out
  },
}

const NAMESPACES = ['AWS/EC2', 'AWS/ApplicationELB', 'AWS/RDS', 'AWS/Lambda', 'AWS/SQS', 'AWS/ECS', 'AWS/DynamoDB', 'AWS/ApiGateway', 'AWS/CloudFront', 'CWAgent']
const METRICS = ['CPUUtilization', 'HTTPCode_Target_5XX_Count', 'TargetResponseTime', 'UnHealthyHostCount', 'FreeStorageSpace', 'DatabaseConnections', 'Errors', 'Throttles', 'Duration', 'ApproximateAgeOfOldestMessage', 'ApproximateNumberOfMessagesVisible', '5xx', '5xxErrorRate']

export const metricAlarm: ResourceDef = {
  type: 'aws_cloudwatch_metric_alarm',
  label: { pt: 'Alarme CloudWatch', en: 'CloudWatch alarm' },
  short: 'Alarm',
  description: { pt: 'Dispara quando uma métrica passa do limite (CPU, erros 5xx, fila parada…) e avisa um tópico SNS.', en: 'Fires when a metric crosses a threshold (CPU, 5xx errors, stuck queue…) and notifies an SNS topic.' },
  icon: 'alarm', color: '#e7157b', lane: 'aws-alarm', group: integration, prefix: 'alarm', docs: 'cloudwatch_metric_alarm',
  autoName: (b) => b.replace(/_/g, '-').slice(0, 255), nameAttrs: ['alarm_name'], uniqueKey: (v) => String(v.alarm_name ?? ''),
  fields: [
    { attr: 'alarm_name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true },
    { attr: 'alarm_description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'namespace', kind: 'string', label: { pt: 'Namespace', en: 'Namespace' }, default: 'AWS/EC2', suggestions: NAMESPACES },
    { attr: 'metric_name', kind: 'string', label: { pt: 'Métrica', en: 'Metric' }, default: 'CPUUtilization', suggestions: METRICS },
    { attr: 'dimensions', kind: 'map', label: { pt: 'Dimensões', en: 'Dimensions' }, help: { pt: 'Ex.: AutoScalingGroupName, LoadBalancer, DBInstanceIdentifier, FunctionName, QueueName.', en: 'E.g. AutoScalingGroupName, LoadBalancer, DBInstanceIdentifier, FunctionName, QueueName.' } },
    { attr: 'statistic', kind: 'enum', label: { pt: 'Estatística', en: 'Statistic' }, options: ['Average', 'Sum', 'Maximum', 'Minimum', 'SampleCount'], default: 'Average' },
    { attr: 'comparison_operator', kind: 'enum', label: { pt: 'Comparação', en: 'Comparison' }, options: ['GreaterThanThreshold', 'GreaterThanOrEqualToThreshold', 'LessThanThreshold', 'LessThanOrEqualToThreshold'], default: 'GreaterThanThreshold' },
    { attr: 'threshold', kind: 'number', label: { pt: 'Limite', en: 'Threshold' }, default: 80 },
    { attr: 'period', kind: 'number', label: { pt: 'Período (s)', en: 'Period (s)' }, default: 300, min: 10, integer: true },
    { attr: 'evaluation_periods', kind: 'number', label: { pt: 'Períodos avaliados', en: 'Evaluation periods' }, default: 2, min: 1, integer: true },
    { attr: 'datapoints_to_alarm', kind: 'number', label: { pt: 'Pontos para alarmar (M de N)', en: 'Datapoints to alarm (M of N)' }, min: 1, integer: true, advanced: true },
    { attr: 'treat_missing_data', kind: 'enum', label: { pt: 'Sem dados', en: 'Missing data' }, options: ['missing', 'notBreaching', 'breaching', 'ignore'], default: 'missing' },
    { attr: 'alarm_actions', kind: 'refs', label: { pt: 'Avisar ao alarmar', en: 'Notify on alarm' }, targets: ['aws_sns_topic'], output: 'arn', literal: ARN },
    { attr: 'ok_actions', kind: 'refs', label: { pt: 'Avisar ao normalizar', en: 'Notify on OK' }, targets: ['aws_sns_topic'], output: 'arn', literal: ARN, advanced: true },
    tagsField,
  ],
  outputs: [],
  summary: (v) => `${String(v.metric_name ?? '—')} ${String(v.comparison_operator ?? '').startsWith('Greater') ? '>' : '<'} ${String(v.threshold ?? '—')}`,
  validate: (v) => {
    const out: Out = []
    for (const a of ['namespace', 'metric_name', 'comparison_operator', 'statistic'] as const) if (!v[a]) out.push({ severity: 'error', path: a, msg: { pt: 'Obrigatório.', en: 'Required.' } })
    for (const a of ['threshold', 'evaluation_periods', 'period'] as const) if (typeof v[a] !== 'number') out.push({ severity: 'error', path: a, msg: { pt: 'Obrigatório.', en: 'Required.' } })
    if (typeof v.period === 'number' && ![10, 20, 30].includes(v.period) && v.period % 60 !== 0) out.push({ severity: 'error', path: 'period', msg: { pt: 'Use 10, 20, 30 ou múltiplos de 60.', en: 'Use 10, 20, 30 or multiples of 60.' } })
    if (typeof v.datapoints_to_alarm === 'number' && typeof v.evaluation_periods === 'number' && v.datapoints_to_alarm > v.evaluation_periods) out.push({ severity: 'error', path: 'datapoints_to_alarm', msg: { pt: 'Não pode passar dos períodos avaliados.', en: 'Cannot exceed the evaluation periods.' } })
    if (typeof v.period === 'number' && typeof v.evaluation_periods === 'number' && v.period * v.evaluation_periods > 86400 * 7) out.push({ severity: 'error', path: 'evaluation_periods', msg: { pt: 'Período × avaliações passa de 7 dias.', en: 'Period × evaluations exceeds 7 days.' } })
    if (!(isRefList(v.alarm_actions) && v.alarm_actions.length)) out.push({ severity: 'warning', path: 'alarm_actions', msg: { pt: 'O alarme não avisa ninguém; aponte para um tópico SNS.', en: 'The alarm notifies nobody; point it at an SNS topic.' } })
    if (!v.dimensions || !Object.keys(v.dimensions as object).length) {
      if (String(v.namespace ?? '').startsWith('AWS/') && v.namespace !== 'AWS/Lambda') out.push({ severity: 'warning', path: 'dimensions', msg: { pt: 'Sem dimensões a métrica costuma não existir (ex.: AutoScalingGroupName, DBInstanceIdentifier).', en: 'Without dimensions the metric usually does not exist (e.g. AutoScalingGroupName, DBInstanceIdentifier).' } })
    }
    return out
  },
}

// ------------------------------------------------------------------ API Gateway (HTTP APIs) and Lambda permissions

export const httpApi: ResourceDef = {
  type: 'aws_apigatewayv2_api',
  label: { pt: 'API (API Gateway HTTP)', en: 'API (API Gateway HTTP)' },
  short: 'HTTP API',
  description: { pt: 'API HTTP ou WebSocket gerenciada, normalmente na frente de Lambdas; CORS embutido.', en: 'Managed HTTP or WebSocket API, usually in front of Lambdas; built-in CORS.' },
  icon: 'api', color: '#e7157b', lane: 'aws-api', group: integration, prefix: 'api', docs: 'apigatewayv2_api',
  autoName: (b) => b.replace(/_/g, '-').slice(0, 128),
  fields: [
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true },
    { attr: 'protocol_type', kind: 'enum', label: { pt: 'Protocolo', en: 'Protocol' }, options: ['HTTP', 'WEBSOCKET'], default: 'HTTP', required: true },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'route_selection_expression', kind: 'string', label: { pt: 'Seleção de rota (WebSocket)', en: 'Route selection (WebSocket)' }, placeholder: '$request.body.action' },
    { attr: 'cors_configuration', kind: 'block', label: { pt: 'CORS', en: 'CORS' }, max: 1, fields: [
      { attr: 'allow_origins', kind: 'list', label: { pt: 'Origens', en: 'Origins' }, placeholder: 'https://app.example.com' },
      { attr: 'allow_methods', kind: 'list', label: { pt: 'Métodos', en: 'Methods' }, default: ['GET', 'POST', 'OPTIONS'], suggestions: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', '*'] },
      { attr: 'allow_headers', kind: 'list', label: { pt: 'Cabeçalhos', en: 'Headers' }, default: ['content-type', 'authorization'] },
      { attr: 'allow_credentials', kind: 'bool', label: { pt: 'Enviar credenciais (cookies)', en: 'Allow credentials (cookies)' } },
      { attr: 'max_age', kind: 'number', label: { pt: 'Cache do preflight (s)', en: 'Preflight cache (s)' }, default: 3600, min: 0, max: 86400, integer: true },
    ] },
    { attr: 'disable_execute_api_endpoint', kind: 'bool', label: { pt: 'Desativar o endpoint padrão', en: 'Disable the default endpoint' }, help: { pt: 'Só com domínio próprio.', en: 'Only with a custom domain.' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'api_endpoint', expr: 'api_endpoint', description: { pt: 'URL da API', en: 'API URL' } }],
  summary: (v) => String(v.protocol_type ?? 'HTTP'),
  validate: (v, ctx) => {
    const out: Out = []
    const ws = v.protocol_type === 'WEBSOCKET'
    if (ws && !v.route_selection_expression) out.push({ severity: 'error', path: 'route_selection_expression', msg: { pt: 'WebSocket precisa da seleção de rota, ex.: $request.body.action.', en: 'WebSocket needs a route selection, e.g. $request.body.action.' } })
    if (ws && v.cors_configuration) out.push({ severity: 'error', path: 'cors_configuration', msg: { pt: 'CORS só para APIs HTTP.', en: 'CORS only for HTTP APIs.' } })
    const cors = first(v.cors_configuration)
    if (cors?.allow_credentials === true && ((cors.allow_origins as string[] | undefined) ?? []).includes('*')) out.push({ severity: 'error', path: 'cors_configuration.0.allow_origins', msg: { pt: 'Com credenciais a origem não pode ser "*".', en: 'With credentials the origin cannot be "*".' } })
    if (!ctx.resources.some((r) => r.type === 'aws_apigatewayv2_stage' && refId(r.values.api_id) === ctx.self.id)) out.push({ severity: 'warning', path: 'name', msg: { pt: 'Sem estágio (aws_apigatewayv2_stage) a API não fica publicada.', en: 'Without a stage (aws_apigatewayv2_stage) the API is not published.' } })
    return out
  },
}

const apiRef = () => refTo('api_id', { pt: 'API', en: 'API' }, ['aws_apigatewayv2_api'], 'id', { required: true })

export const apiIntegration: ResourceDef = {
  type: 'aws_apigatewayv2_integration',
  label: { pt: 'Integração da API', en: 'API integration' },
  short: 'Integration',
  description: { pt: 'Para onde a rota envia a requisição: uma Lambda (AWS_PROXY) ou uma URL (HTTP_PROXY).', en: 'Where a route sends the request: a Lambda (AWS_PROXY) or a URL (HTTP_PROXY).' },
  icon: 'connector', color: '#c7135f', lane: 'aws-api-part', group: integration, prefix: 'integration', docs: 'apigatewayv2_integration',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.api_id ?? '')}|${JSON.stringify(v.integration_uri ?? '')}`,
  fields: [
    apiRef(),
    { attr: 'integration_type', kind: 'enum', label: { pt: 'Tipo', en: 'Type' }, options: ['AWS_PROXY', 'HTTP_PROXY', 'MOCK'], default: 'AWS_PROXY', required: true },
    { attr: 'integration_uri', kind: 'string', label: { pt: 'Destino', en: 'Target' }, help: { pt: 'Lambda deste módulo ou URL https://….', en: 'A Lambda of this module or an https://… URL.' }, ref: { targets: ['aws_lambda_function'], output: 'invoke_arn' }, autoLink: true },
    { attr: 'integration_method', kind: 'string', label: { pt: 'Método', en: 'Method' }, help: { pt: 'Lambda sempre usa POST.', en: 'Lambda always uses POST.' }, default: 'POST', suggestions: ['POST', 'ANY', 'GET'] },
    { attr: 'payload_format_version', kind: 'enum', label: { pt: 'Formato do evento', en: 'Payload format' }, options: ['2.0', '1.0'], default: '2.0' },
    { attr: 'timeout_milliseconds', kind: 'number', label: { pt: 'Tempo limite (ms)', en: 'Timeout (ms)' }, min: 50, max: 30000, integer: true, advanced: true },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' }, advanced: true },
  ],
  outputs: [],
  summary: (v) => String(v.integration_type ?? 'AWS_PROXY'),
  validate: (v, ctx) => {
    const out: Out = []
    const type = v.integration_type
    const target = find(ctx, v.integration_uri)
    if (type !== 'MOCK' && !v.integration_uri) out.push({ severity: 'error', path: 'integration_uri', msg: { pt: 'Informe o destino.', en: 'Set the target.' } })
    if (type === 'MOCK' && v.integration_uri) out.push({ severity: 'error', path: 'integration_uri', msg: { pt: 'MOCK não tem destino.', en: 'MOCK has no target.' } })
    if (type === 'HTTP_PROXY' && target) out.push({ severity: 'error', path: 'integration_type', msg: { pt: 'Lambda usa AWS_PROXY.', en: 'Lambda uses AWS_PROXY.' } })
    if (type === 'HTTP_PROXY' && typeof v.integration_uri === 'string' && !/^https?:\/\//.test(v.integration_uri)) out.push({ severity: 'error', path: 'integration_uri', msg: { pt: 'Use uma URL http(s)://.', en: 'Use an http(s):// URL.' } })
    if (type === 'AWS_PROXY' && v.integration_method && v.integration_method !== 'POST') out.push({ severity: 'error', path: 'integration_method', msg: { pt: 'Integração com Lambda usa POST.', en: 'A Lambda integration uses POST.' } })
    const api = find(ctx, v.api_id)
    if (api?.values.protocol_type === 'WEBSOCKET' && v.payload_format_version === '2.0') out.push({ severity: 'error', path: 'payload_format_version', msg: { pt: 'WebSocket usa o formato 1.0.', en: 'WebSocket uses format 1.0.' } })
    if (target) out.push(...permissionIssue('integration_uri', ctx, v.integration_uri, 'apigateway.amazonaws.com', refId(v.api_id)))
    return out
  },
}

export const apiRoute: ResourceDef = {
  type: 'aws_apigatewayv2_route',
  label: { pt: 'Rota da API', en: 'API route' },
  short: 'Route',
  description: { pt: 'Método e caminho (GET /items, ANY /{proxy+} ou $default) ligados a uma integração.', en: 'Method and path (GET /items, ANY /{proxy+} or $default) wired to an integration.' },
  icon: 'branch', color: '#c7135f', lane: 'aws-api-part', group: integration, prefix: 'route', docs: 'apigatewayv2_route',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.api_id ?? '')}|${String(v.route_key ?? '')}`,
  fields: [
    apiRef(),
    { attr: 'route_key', kind: 'string', label: { pt: 'Rota', en: 'Route' }, required: true, default: '$default', suggestions: ['$default', 'GET /', 'ANY /{proxy+}', 'GET /items', 'POST /items', '$connect', '$disconnect'] },
    { attr: 'target', kind: 'string', label: { pt: 'Integração', en: 'Integration' }, ref: { targets: ['aws_apigatewayv2_integration'], output: 'id', format: 'integrations/{}' }, autoLink: true, placeholder: 'integrations/abc1234' },
    { attr: 'authorization_type', kind: 'enum', label: { pt: 'Autorização', en: 'Authorization' }, help: { pt: 'AWS_IAM exige requisições assinadas (SigV4).', en: 'AWS_IAM requires signed (SigV4) requests.' }, options: ['NONE', 'AWS_IAM'], advanced: true },
  ],
  outputs: [],
  summary: (v) => String(v.route_key ?? '—'),
  validate: (v, ctx) => {
    const out: Out = []
    const key = String(v.route_key ?? '')
    const api = find(ctx, v.api_id)
    const ws = api?.values.protocol_type === 'WEBSOCKET'
    if (key && !ws && !/^(\$default|(ANY|GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \/\S*)$/.test(key)) out.push({ severity: 'error', path: 'route_key', msg: { pt: 'Use "MÉTODO /caminho" ou $default.', en: 'Use "METHOD /path" or $default.' } })
    if (!v.target) out.push({ severity: 'warning', path: 'target', msg: { pt: 'Rota sem integração responde 404.', en: 'A route without an integration answers 404.' } })
    const integ = find(ctx, v.target)
    if (integ && !same(integ.values.api_id, v.api_id)) out.push({ severity: 'error', path: 'target', msg: { pt: 'A integração é de outra API.', en: 'The integration belongs to another API.' } })
    return out
  },
}

export const apiStage: ResourceDef = {
  type: 'aws_apigatewayv2_stage',
  label: { pt: 'Estágio da API', en: 'API stage' },
  short: 'Stage',
  description: { pt: 'Publica a API ($default fica na raiz da URL), com limites de requisições e logs de acesso.', en: 'Publishes the API ($default sits at the URL root), with request limits and access logs.' },
  icon: 'environment', color: '#c7135f', lane: 'aws-api-part', group: integration, prefix: 'stage', docs: 'apigatewayv2_stage',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.api_id ?? '')}|${String(v.name ?? '')}`,
  fields: [
    apiRef(),
    { attr: 'name', kind: 'string', label: { pt: 'Nome', en: 'Name' }, required: true, default: '$default', pattern: { re: '^(\\$default|[A-Za-z0-9_-]{1,128})$', msg: { pt: '$default ou letras, números, _ e -.', en: '$default or letters, digits, _ and -.' } } },
    { attr: 'auto_deploy', kind: 'bool', label: { pt: 'Publicar a cada mudança', en: 'Deploy on every change' }, default: true },
    { attr: 'description', kind: 'string', label: { pt: 'Descrição', en: 'Description' } },
    { attr: 'default_route_settings', kind: 'block', label: { pt: 'Limites', en: 'Limits' }, max: 1, fields: [
      { attr: 'throttling_rate_limit', kind: 'number', label: { pt: 'Requisições por segundo', en: 'Requests per second' }, default: 100, min: 0 },
      { attr: 'throttling_burst_limit', kind: 'number', label: { pt: 'Pico', en: 'Burst' }, default: 200, min: 0, integer: true },
      { attr: 'detailed_metrics_enabled', kind: 'bool', label: { pt: 'Métricas por rota', en: 'Per-route metrics' }, advanced: true },
    ] },
    { attr: 'access_log_settings', kind: 'block', label: { pt: 'Logs de acesso', en: 'Access logs' }, max: 1, fields: [
      refTo('destination_arn', { pt: 'Grupo de logs', en: 'Log group' }, ['aws_cloudwatch_log_group'], 'arn', { required: true }),
      { attr: 'format', kind: 'string', label: { pt: 'Formato', en: 'Format' }, required: true, default: JSON.stringify({ requestId: '$context.requestId', ip: '$context.identity.sourceIp', method: '$context.httpMethod', path: '$context.path', status: '$context.status', latency: '$context.responseLatency', error: '$context.integrationErrorMessage' }) },
    ] },
    { attr: 'stage_variables', kind: 'map', label: { pt: 'Variáveis do estágio', en: 'Stage variables' }, advanced: true },
    tagsField,
  ],
  outputs: [{ name: 'invoke_url', expr: 'invoke_url', description: { pt: 'URL do estágio', en: 'Stage URL' } }],
  summary: (v) => `${String(v.name ?? '—')}${v.auto_deploy === true ? ' · auto' : ''}`,
  validate: (v, ctx) => {
    const out: Out = []
    const api = find(ctx, v.api_id)
    if (api?.values.protocol_type === 'WEBSOCKET' && v.name === '$default') out.push({ severity: 'error', path: 'name', msg: { pt: 'WebSocket não usa $default; dê um nome (ex.: prod).', en: 'WebSocket takes no $default; name it (e.g. prod).' } })
    if (api && api.values.protocol_type !== 'WEBSOCKET' && v.auto_deploy !== true) out.push({ severity: 'warning', path: 'auto_deploy', msg: { pt: 'Sem publicação automática as mudanças não entram no ar (não há aws_apigatewayv2_deployment aqui).', en: 'Without auto deploy changes never go live (there is no aws_apigatewayv2_deployment here).' } })
    if (!v.default_route_settings) out.push({ severity: 'warning', path: 'default_route_settings', msg: { pt: 'Sem limite de requisições, um pico vira custo nas Lambdas.', en: 'Without request limits a spike turns into Lambda cost.' } })
    return out
  },
}

const PRINCIPAL_SOURCE: Record<string, string> = {
  'apigateway.amazonaws.com': 'aws_apigatewayv2_api',
  'events.amazonaws.com': 'aws_cloudwatch_event_rule',
  'sns.amazonaws.com': 'aws_sns_topic',
  's3.amazonaws.com': 'aws_s3_bucket',
}

export const lambdaPermission: ResourceDef = {
  type: 'aws_lambda_permission',
  label: { pt: 'Permissão de invocação Lambda', en: 'Lambda invoke permission' },
  short: 'Lambda permission',
  description: { pt: 'Deixa API Gateway, EventBridge, SNS ou S3 invocarem a função, limitado à origem.', en: 'Lets API Gateway, EventBridge, SNS or S3 invoke the function, limited to the source.' },
  icon: 'iam', color: '#ed7100', lane: 'aws-event', group: integration, prefix: 'allow_invoke', docs: 'lambda_permission',
  autoName: () => null, uniqueKey: (v) => `${JSON.stringify(v.function_name ?? '')}|${String(v.principal ?? '')}|${JSON.stringify(v.source_arn ?? '')}`,
  fields: [
    refTo('function_name', { pt: 'Função', en: 'Function' }, ['aws_lambda_function'], 'function_name', { required: true }),
    { attr: 'principal', kind: 'string', label: { pt: 'Quem invoca', en: 'Invoker' }, required: true, default: 'apigateway.amazonaws.com', suggestions: Object.keys(PRINCIPAL_SOURCE) },
    { attr: 'source_arn', kind: 'string', label: { pt: 'Origem', en: 'Source' }, help: { pt: 'Limita a uma API, regra, tópico ou bucket deste módulo.', en: 'Limits to an API, rule, topic or bucket of this module.' }, ref: { targets: Object.values(PRINCIPAL_SOURCE), output: 'arn', byType: { aws_apigatewayv2_api: { output: 'execution_arn', format: '{}/*/*' } } }, autoLink: true, pattern: ARN },
    { attr: 'action', kind: 'string', label: { pt: 'Ação', en: 'Action' }, required: true, default: 'lambda:InvokeFunction', advanced: true },
    { attr: 'statement_id', kind: 'string', label: { pt: 'ID da declaração', en: 'Statement ID' }, advanced: true },
    { attr: 'source_account', kind: 'string', label: { pt: 'Conta de origem (S3)', en: 'Source account (S3)' }, pattern: { re: '^\\d{12}$', msg: { pt: 'ID de conta com 12 dígitos.', en: '12-digit account ID.' } }, advanced: true },
  ],
  outputs: [],
  summary: (v) => String(v.principal ?? '—').replace('.amazonaws.com', ''),
  validate: (v, ctx) => {
    const out: Out = []
    const src = find(ctx, v.source_arn)
    const want = PRINCIPAL_SOURCE[String(v.principal ?? '')]
    if (!v.source_arn && String(v.principal ?? '').endsWith('.amazonaws.com')) out.push({ severity: 'warning', path: 'source_arn', msg: { pt: 'Sem origem, qualquer recurso desse serviço (de qualquer conta) pode invocar a função.', en: 'Without a source, any resource of that service (in any account) can invoke the function.' } })
    if (src && want && src.type !== want) out.push({ severity: 'error', path: 'source_arn', msg: { pt: `${String(v.principal)} não combina com ${src.type}.`, en: `${String(v.principal)} does not match ${src.type}.` } })
    if (v.principal === 's3.amazonaws.com' && !v.source_account) out.push({ severity: 'warning', path: 'source_account', msg: { pt: 'Para S3 informe também a conta de origem (nomes de bucket podem ser recriados por outros).', en: 'For S3 also set the source account (bucket names can be recreated by others).' } })
    if (v.principal === '*') out.push({ severity: 'error', path: 'principal', msg: { pt: 'Principal "*" deixa qualquer um invocar a função.', en: 'Principal "*" lets anyone invoke the function.' } })
    return out
  },
}
