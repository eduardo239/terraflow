import { describe, expect, it } from 'vitest'
import { generate } from '../src/core/generate'
import type { Project } from '../src/core/project'
import { TEMPLATES } from '../src/core/templates'
import { validate } from '../src/core/validate'

const tpl = (id: string) => TEMPLATES.find((t) => t.id === id)!.build()
const file = (p: Project, path: string) => generate(p).find((f) => f.path === path)!.content
const byName = (p: Project, name: string) => p.resources.find((r) => r.name === name)!
const set = (p: Project, name: string, values: Record<string, unknown>): Project => ({ ...p, resources: p.resources.map((r) => (r.name === name ? { ...r, values: { ...r.values, ...values } } : r)) as Project['resources'] })
const issuesOf = (p: Project, name: string) => validate(p).filter((i) => i.resource === byName(p, name).id)

describe('AWS storage, edge and integration templates', () => {
  it('validate without issues', () => {
    for (const id of ['aws-static-site', 'aws-serverless-api']) { const p = tpl(id); expect(validate(p).map((i) => [p.resources.find((r) => r.id === i.resource)?.name, i.path, i.msg.en]), id).toEqual([]) }
  })

  it('builds the CloudFront read policy and the ACM validation record', () => {
    const a = file(tpl('aws-static-site'), 'aws.tf')
    expect(a).toContain('\\"Resource\\":\\"${aws_s3_bucket.site.arn}/*\\"')
    expect(a).toContain('\\"AWS:SourceArn\\":\\"${aws_cloudfront_distribution.cdn.arn}\\"')
    expect(a).toContain('name    = tolist(aws_acm_certificate.cert.domain_validation_options)[0].resource_record_name')
    expect(a).toContain('records = [tolist(aws_acm_certificate.cert.domain_validation_options)[0].resource_record_value]')
    expect(a).toMatch(/acm_certificate_arn\s+= aws_acm_certificate_validation\.cert_validation\.certificate_arn/)
    expect(a).toContain('domain_name              = aws_s3_bucket.site.bucket_regional_domain_name')
    expect(a).toMatch(/name\s+= aws_cloudfront_distribution\.cdn\.domain_name/)
    expect(a).toMatch(/zone_id\s+= aws_cloudfront_distribution\.cdn\.hosted_zone_id/)
    expect(a).toContain('create_before_destroy = true')
  })

  it('wires API Gateway, Lambda permissions, SNS → SQS and the DLQ', () => {
    const a = file(tpl('aws-serverless-api'), 'aws.tf')
    expect(a).toContain('target    = "integrations/${aws_apigatewayv2_integration.api_lambda.id}"')
    expect(a).toContain('integration_uri        = aws_lambda_function.api_fn.invoke_arn')
    expect(a).toContain('source_arn    = "${aws_apigatewayv2_api.api.execution_arn}/*/*"')
    expect(a).toContain('source_arn    = aws_cloudwatch_event_rule.nightly.arn')
    expect(a).toContain('\\"deadLetterTargetArn\\":\\"${aws_sqs_queue.jobs_dlq.arn}\\"')
    expect(a).toContain('\\"aws:SourceArn\\":\\"${aws_sns_topic.events.arn}\\"')
    expect(a).toContain('\\"Resource\\":\\"${aws_sqs_queue.jobs.arn}\\"')
    expect(a).toContain('alarm_actions       = [aws_sns_topic.alerts.arn]')
  })

  it('flags the usual mistakes', () => {
    const site = tpl('aws-static-site')
    const kmsOrigin = set(site, 'site_encryption', { rule: [{ apply_server_side_encryption_by_default: [{ sse_algorithm: 'aws:kms' }], bucket_key_enabled: true }] })
    expect(issuesOf(kmsOrigin, 'cdn').map((i) => i.severity)).toContain('error')
    expect(issuesOf(set(site, 'cdn', { aliases: ['shop.example.com'] }), 'cdn').map((i) => i.path)).toContain('aliases')
    expect(issuesOf(set(site, 'www', { ttl: 300 }), 'www').map((i) => i.path)).toContain('ttl')
    const noPab = { ...site, resources: site.resources.filter((r) => r.type !== 'aws_s3_bucket_public_access_block') }
    expect(issuesOf(noPab, 'site').map((i) => i.severity)).toEqual(['warning'])
    const publicPolicy = set(site, 'site_policy', { policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: 'arn:aws:s3:::x/*' }] }) })
    expect(issuesOf(publicPolicy, 'site_policy').map((i) => i.severity)).toContain('error')

    const api = tpl('aws-serverless-api')
    const noPermission = { ...api, resources: api.resources.filter((r) => r.name !== 'api_invoke') }
    expect(issuesOf(noPermission, 'api_lambda').map((i) => i.msg.en).join()).toContain('apigateway.amazonaws.com')
    const noQueuePolicy = { ...api, resources: api.resources.filter((r) => r.name !== 'jobs_policy') }
    expect(issuesOf(noQueuePolicy, 'events_to_jobs').map((i) => i.path)).toContain('endpoint')
    expect(issuesOf(set(api, 'jobs', { fifo_queue: true }), 'jobs').map((i) => i.path)).toEqual(expect.arrayContaining(['name', 'redrive_policy']))
    expect(issuesOf(set(api, 'nightly', { schedule_expression: 'rate(5 minute)' }), 'nightly').map((i) => i.path)).toContain('schedule_expression')
    expect(issuesOf(set(api, 'fn_errors', { period: 90 }), 'fn_errors').map((i) => i.path)).toContain('period')
    expect(issuesOf(set(api, 'api_default', { route_key: 'get /items' }), 'api_default').map((i) => i.path)).toContain('route_key')
  })
})
