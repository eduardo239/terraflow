import { resourceDef } from '../src/catalog'
import type { Values } from '../src/catalog/types'
import { createResource, emptyProject, type Project, type Resource } from '../src/core/project'

function add(p: Project, type: string, name: string, values: Values): [Project, Resource] {
  const r = createResource(p, type)
  r.name = name
  r.values = { ...r.values, ...(r.values.name ? { name: `${p.name}-${name}`.replace(/_/g, '-') } : {}), ...resourceDef(type)!.initValues?.(`${p.name}-${name}`), ...values }
  return [{ ...p, resources: [...p.resources, r] }, r]
}

/** Every network service in one project: manual NAT IPs, reserved VM IP, both PSC kinds, public DNS. */
export function edgeProject(): { p: Project; ids: Record<string, string> } {
  let p = emptyProject('edge')
  const ids: Record<string, string> = {}
  const put = (type: string, name: string, values: Values) => { const [np, r] = add(p, type, name, values); p = np; ids[name] = r.id }
  put('google_compute_network', 'vpc', {})
  put('google_compute_subnetwork', 'subnet', { network: { $ref: ids.vpc }, ip_cidr_range: '10.10.0.0/24', region: 'us-central1' })
  put('google_compute_address', 'nat_ip_a', { region: 'us-central1' })
  put('google_compute_address', 'nat_ip_b', { region: 'us-central1' })
  put('google_compute_address', 'web_ip', { region: 'us-central1', network_tier: 'PREMIUM' })
  put('google_compute_address', 'psc_ip', { address_type: 'INTERNAL', region: 'us-central1', subnetwork: { $ref: ids.subnet }, address: '10.10.0.50' })
  put('google_compute_instance', 'web', { zone: 'us-central1-a', network_interface: [{ subnetwork: { $ref: ids.subnet }, access_config: [{ nat_ip: { $ref: ids.web_ip } }] }] })
  put('google_compute_router', 'router', { network: { $ref: ids.vpc }, region: 'us-central1', bgp: [{ asn: 64514, advertise_mode: 'CUSTOM', advertised_groups: ['ALL_SUBNETS'] }] })
  put('google_compute_router_nat', 'nat', {
    router: { $ref: ids.router },
    region: 'us-central1',
    nat_ip_allocate_option: 'MANUAL_ONLY',
    nat_ips: [{ $ref: ids.nat_ip_a }, { $ref: ids.nat_ip_b }],
    source_subnetwork_ip_ranges_to_nat: 'LIST_OF_SUBNETWORKS',
    subnetwork: [{ name: { $ref: ids.subnet }, source_ip_ranges_to_nat: ['ALL_IP_RANGES'] }],
  })
  put('google_compute_forwarding_rule', 'psc', { region: 'us-central1', target: 'projects/producer/regions/us-central1/serviceAttachments/db', network: { $ref: ids.vpc }, ip_address: { $ref: ids.psc_ip }, allow_psc_global_access: true })
  put('google_dns_managed_zone', 'public', { dns_name: 'example.com.', visibility: 'public', dnssec_config: [{ state: 'on' }] })
  put('google_dns_record_set', 'www', { managed_zone: { $ref: ids.public }, name: 'www.example.com.', type: 'A', ttl: 300, rrdatas: ['203.0.113.10'] })
  put('google_dns_record_set', 'www_txt', { managed_zone: { $ref: ids.public }, name: 'www.example.com.', type: 'TXT', ttl: 300, rrdatas: ['"v=spf1 -all"'] })
  return { p, ids }
}

/** Resources the templates do not cover: attached disk, zonal MIG, Interconnect, project refs. */
export function hybridProject(): { p: Project; ids: Record<string, string> } {
  let p = emptyProject('hybrid')
  const ids: Record<string, string> = {}
  const put = (type: string, name: string, values: Values) => { const [np, r] = add(p, type, name, values); p = np; ids[name] = r.id }
  put('google_project', 'app', { project_id: 'hybrid-app-0001', name: 'Hybrid app', org_id: { $var: 'org_id' }, billing_account: { $var: 'billing_account' }, auto_create_network: false })
  put('google_compute_network', 'vpc', { project: { $ref: ids.app } })
  put('google_compute_subnetwork', 'subnet', { project: { $ref: ids.app }, network: { $ref: ids.vpc }, ip_cidr_range: '10.30.0.0/24', region: 'us-central1' })
  put('google_compute_disk', 'data', { project: { $ref: ids.app }, zone: 'us-central1-a', type: 'pd-ssd', size: 200 })
  put('google_compute_instance', 'db', { project: { $ref: ids.app }, zone: 'us-central1-a', network_interface: [{ subnetwork: { $ref: ids.subnet } }], attached_disk: [{ source: { $ref: ids.data }, device_name: 'data', mode: 'READ_WRITE' }] })
  put('google_compute_health_check', 'tcp', { project: { $ref: ids.app }, tcp_health_check: [{ port: 5432 }] })
  put('google_compute_instance_template', 'worker_tpl', { project: { $ref: ids.app }, machine_type: 'e2-medium', disk: [{ source_image: 'debian-cloud/debian-12', boot: true }], network_interface: [{ subnetwork: { $ref: ids.subnet } }] })
  put('google_compute_instance_group_manager', 'workers', { project: { $ref: ids.app }, zone: 'us-central1-a', base_instance_name: 'worker', version: [{ instance_template: { $ref: ids.worker_tpl } }], target_size: 2, auto_healing_policies: [{ health_check: { $ref: ids.tcp }, initial_delay_sec: 120 }] })
  put('google_compute_firewall', 'allow_hc', { project: { $ref: ids.app }, network: { $ref: ids.vpc }, allow: [{ protocol: 'tcp', ports: ['5432'] }], source_ranges: ['35.191.0.0/16', '130.211.0.0/22'] })
  put('google_compute_router', 'partner_router', { project: { $ref: ids.app }, network: { $ref: ids.vpc }, region: 'us-central1', bgp: [{ asn: 16550 }] })
  put('google_compute_interconnect_attachment', 'partner_a', { project: { $ref: ids.app }, region: 'us-central1', router: { $ref: ids.partner_router }, type: 'PARTNER', edge_availability_domain: 'AVAILABILITY_DOMAIN_1', admin_enabled: true })
  put('google_compute_interconnect_attachment', 'partner_b', { project: { $ref: ids.app }, region: 'us-central1', router: { $ref: ids.partner_router }, type: 'PARTNER', edge_availability_domain: 'AVAILABILITY_DOMAIN_2', admin_enabled: true })
  put('google_compute_router', 'dedicated_router', { project: { $ref: ids.app }, network: { $ref: ids.vpc }, region: 'us-central1', bgp: [{ asn: 64600 }] })
  put('google_compute_interconnect_attachment', 'dedicated', { project: { $ref: ids.app }, region: 'us-central1', router: { $ref: ids.dedicated_router }, type: 'DEDICATED', interconnect: 'projects/hybrid-app-0001/global/interconnects/dc1', vlan_tag8021q: 100, bandwidth: 'BPS_10G' })
  put('google_compute_router_interface', 'dedicated_if', { project: { $ref: ids.app }, region: 'us-central1', router: { $ref: ids.dedicated_router }, interconnect_attachment: { $ref: ids.dedicated }, ip_range: { $ref: ids.dedicated } })
  put('google_compute_router_peer', 'dedicated_peer', { project: { $ref: ids.app }, region: 'us-central1', router: { $ref: ids.dedicated_router }, interface: { $ref: ids.dedicated_if }, peer_asn: 65010 })
  put('google_storage_bucket', 'backups', { project: { $ref: ids.app }, name: 'hybrid-backups-example-0001', location: 'US', storage_class: 'NEARLINE' })
  put('google_pubsub_topic', 'alerts', { project: { $ref: ids.app }, message_storage_policy: [{ allowed_persistence_regions: ['us-central1'] }] })
  put('google_pubsub_subscription', 'alerts_push', { project: { $ref: ids.app }, topic: { $ref: ids.alerts }, push_config: [{ push_endpoint: 'https://alerts.example.com/hook' }] })
  return { p, ids }
}

/** Databases and security resources the templates do not cover. */
export function dataProject(): { p: Project; ids: Record<string, string> } {
  let p = emptyProject('data')
  const ids: Record<string, string> = {}
  const put = (type: string, name: string, values: Values) => { const [np, r] = add(p, type, name, values); p = np; ids[name] = r.id }
  put('google_folder', 'apps', { display_name: 'apps', parent: { $var: 'org_id' } })
  put('google_compute_network', 'vpc', {})
  put('google_compute_global_address', 'psa_range', { purpose: 'VPC_PEERING', address_type: 'INTERNAL', network: { $ref: ids.vpc }, address: '10.200.0.0', prefix_length: 16 })
  put('google_service_networking_connection', 'psa', { network: { $ref: ids.vpc }, service: 'servicenetworking.googleapis.com', reserved_peering_ranges: [{ $ref: ids.psa_range }] })
  put('google_alloydb_cluster', 'alloy', { cluster_id: 'data-alloy', location: 'us-central1', network_config: [{ network: { $ref: ids.vpc } }], initial_user: [{ user: 'postgres', password: { $var: 'db_password' } }], continuous_backup_config: [{ enabled: true, recovery_window_days: 14 }] })
  put('google_alloydb_instance', 'alloy_primary', { cluster: { $ref: ids.alloy }, instance_id: 'primary', instance_type: 'PRIMARY', machine_config: [{ cpu_count: 2 }] })
  put('google_alloydb_instance', 'alloy_reads', { cluster: { $ref: ids.alloy }, instance_id: 'reads', instance_type: 'READ_POOL', read_pool_config: [{ node_count: 2 }], machine_config: [{ cpu_count: 2 }] })
  put('google_sql_database_instance', 'mysql', { database_version: 'MYSQL_8_0', region: 'us-central1', settings: [{ tier: 'db-custom-1-3840', ip_configuration: [{ private_network: { $ref: ids.vpc }, ipv4_enabled: false }], backup_configuration: [{ enabled: true, binary_log_enabled: true }] }] })
  put('google_sql_user', 'mysql_app', { name: 'app', instance: { $ref: ids.mysql }, type: 'BUILT_IN', password: { $var: 'db_password' }, host: '%' })
  put('google_spanner_instance', 'spanner', { name: 'data-spanner', display_name: 'Data Spanner', config: 'regional-us-central1', edition: 'STANDARD', processing_units: 100 })
  put('google_spanner_database', 'orders', { instance: { $ref: ids.spanner }, name: 'orders', ddl: ['CREATE TABLE orders (id STRING(36) NOT NULL, total NUMERIC) PRIMARY KEY (id)'], version_retention_period: '3d' })
  put('google_firestore_database', 'docs', { name: '(default)', location_id: 'nam5', type: 'FIRESTORE_NATIVE', delete_protection_state: 'DELETE_PROTECTION_ENABLED' })
  put('google_filestore_instance', 'share', { tier: 'BASIC_HDD', location: 'us-central1-a', file_shares: [{ name: 'share1', capacity_gb: 1024 }], networks: [{ network: { $ref: ids.vpc }, modes: ['MODE_IPV4'], connect_mode: 'PRIVATE_SERVICE_ACCESS' }] })
  put('google_project_iam_custom_role', 'reader', { role_id: 'bucket_reader', title: 'Bucket reader', permissions: ['storage.objects.get', 'storage.objects.list'] })
  put('google_service_account', 'etl', { account_id: 'data-etl-runner' })
  put('google_project_iam_member', 'etl_reader', { project: { $var: 'project_id' }, role: { $ref: ids.reader }, member: { $ref: ids.etl } })
  put('google_folder_iam_member', 'devs_viewer', { folder: { $ref: ids.apps }, role: 'roles/viewer', member: 'group:devs@example.com' })
  put('google_org_policy_policy', 'folder_locations', { parent: { $ref: ids.apps }, name: 'gcp.resourceLocations', spec: [{ inherit_from_parent: true, rules: [{ values: [{ allowed_values: ['in:us-locations'] }] }] }] })
  put('google_access_context_manager_access_policy', 'scoped', { title: 'scoped', parent: { $var: 'org_id' }, scopes: ['folders/123456789'] })
  put('google_access_context_manager_service_perimeter', 'legacy', { parent: 'accessPolicies/987654321', name: 'legacy', title: 'Legacy', status: [{ resources: ['projects/111111111111'], restricted_services: ['storage.googleapis.com'] }], spec: [{ resources: ['projects/111111111111'], restricted_services: ['storage.googleapis.com', 'bigquery.googleapis.com'] }], use_explicit_dry_run_spec: true })
  return { p, ids }
}

/** Serverless pieces the template does not cover: connector, Cloud SQL volume, HTTP function, function invoker. */
export function serverlessProject(): { p: Project; ids: Record<string, string> } {
  let p = emptyProject('svl')
  const ids: Record<string, string> = {}
  const put = (type: string, name: string, values: Values) => { const [np, r] = add(p, type, name, values); p = np; ids[name] = r.id }
  put('google_compute_network', 'vpc', {})
  put('google_compute_subnetwork', 'subnet', { network: { $ref: ids.vpc }, ip_cidr_range: '10.40.0.0/24', region: 'us-central1' })
  put('google_vpc_access_connector', 'conn', { region: 'us-central1', network: { $ref: ids.vpc }, ip_cidr_range: '10.8.0.0/28', min_instances: 2, max_instances: 3 })
  put('google_sql_database_instance', 'db', { database_version: 'POSTGRES_16', region: 'us-central1', settings: [{ tier: 'db-custom-1-3840', ip_configuration: [{ ipv4_enabled: true }], backup_configuration: [{ enabled: true }] }] })
  put('google_service_account', 'app', { account_id: 'svl-app-runner' })
  put('google_cloud_run_v2_service', 'web', {
    location: 'us-central1',
    ingress: 'INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER',
    template: [{
      containers: [{ image: 'us-docker.pkg.dev/cloudrun/container/hello', env: [{ name: 'DB_HOST', value: '/cloudsql' }, { name: 'DB_PASSWORD', value_source: [{ secret_key_ref: [{ secret: 'db-password', version: 'latest' }] }] }], volume_mounts: [{ name: 'cloudsql', mount_path: '/cloudsql' }] }],
      service_account: { $ref: ids.app },
      volumes: [{ name: 'cloudsql', cloud_sql_instance: [{ instances: [{ $ref: ids.db }] }] }],
      vpc_access: [{ connector: { $ref: ids.conn }, egress: 'ALL_TRAFFIC' }],
      timeout: '60s',
    }],
    deletion_protection: false,
  })
  put('google_cloudfunctions2_function', 'hello', {
    location: 'us-central1',
    build_config: [{ runtime: 'python312', entry_point: 'hello', source: [{ storage_source: [{ bucket: 'svl-source-bucket', object: 'hello.zip' }] }] }],
    service_config: [{ available_memory: '256M', ingress_settings: 'ALLOW_ALL', service_account_email: { $ref: ids.app }, vpc_connector: { $ref: ids.conn }, vpc_connector_egress_settings: 'PRIVATE_RANGES_ONLY' }],
  })
  put('google_cloud_run_v2_service_iam_member', 'hello_public', { name: { $ref: ids.hello }, location: 'us-central1', role: 'roles/run.invoker', member: 'allUsers' })
  return { p, ids }
}

/** GitHub and IAM pieces the GitHub → Google Cloud template does not cover. */
export function githubProject(): { p: Project; ids: Record<string, string> } {
  let p = emptyProject('gh')
  const ids: Record<string, string> = {}
  const put = (type: string, name: string, values: Values) => { const [np, r] = add(p, type, name, values); p = np; ids[name] = r.id }
  put('github_team', 'platform', { name: 'platform', privacy: 'closed' })
  put('github_team', 'sre', { name: 'sre', parent_team_id: { $ref: ids.platform } })
  put('github_repository', 'infra', { name: 'gh-infra', visibility: 'public', auto_init: true, topics: ['terraform'], security_and_analysis: [{ secret_scanning: [{ status: 'enabled' }], secret_scanning_push_protection: [{ status: 'enabled' }] }] })
  put('github_branch', 'trunk', { repository: { $ref: ids.infra }, branch: 'trunk' })
  put('github_branch', 'feature', { repository: { $ref: ids.infra }, branch: 'feature/login', source_branch: { $ref: ids.trunk } })
  put('github_branch_default', 'default', { repository: { $ref: ids.infra }, branch: { $ref: ids.trunk } })
  put('github_repository_environment', 'staging', { repository: { $ref: ids.infra }, environment: 'staging', wait_timer: 5, deployment_branch_policy: [{ protected_branches: false, custom_branch_policies: true }] })
  put('github_branch_protection', 'protect_trunk', { repository_id: { $ref: ids.infra }, pattern: 'trunk', required_pull_request_reviews: [{ required_approving_review_count: 2, require_code_owner_reviews: true }], required_status_checks: [{ strict: true, contexts: ['ci'] }] })
  put('github_repository_ruleset', 'tags', { repository: { $ref: ids.infra }, name: 'release-tags', target: 'tag', enforcement: 'active', conditions: [{ ref_name: [{ include: ['refs/tags/v*'], exclude: [] }] }], rules: [{ deletion: true, update: true }] })
  put('github_repository_ruleset', 'deploys', { repository: { $ref: ids.infra }, name: 'deploy-first', target: 'branch', enforcement: 'active', conditions: [{ ref_name: [{ include: ['~DEFAULT_BRANCH'], exclude: ['refs/heads/sandbox'] }] }], rules: [{ required_deployments: [{ required_deployment_environments: [{ $ref: ids.staging }] }], branch_name_pattern: [{ operator: 'regex', pattern: '^(feature|fix)/' }] }] })
  put('github_repository_file', 'codeowners', { repository: { $ref: ids.infra }, branch: { $ref: ids.feature }, file: '.github/CODEOWNERS', content: '* @my-org/platform\n', overwrite_on_create: true })
  put('github_repository_pull_request', 'login', { base_repository: { $ref: ids.infra }, head_ref: { $ref: ids.feature }, base_ref: { $ref: ids.trunk }, title: 'Login', body: 'Adds ${login} with %{ template } markers kept literal.' })
  put('github_team_repository', 'platform_infra', { team_id: { $ref: ids.platform }, repository: { $ref: ids.infra }, permission: 'maintain' })
  put('github_repository_collaborator', 'auditor', { repository: { $ref: ids.infra }, username: 'octocat', permission: 'pull' })
  put('google_iam_workload_identity_pool', 'ci', { workload_identity_pool_id: 'gh-ci' })
  put('google_iam_workload_identity_pool_provider', 'ci_gh', { workload_identity_pool_id: { $ref: ids.ci }, workload_identity_pool_provider_id: 'gh-ci-github', attribute_condition: 'assertion.repository_owner == "my-org"', oidc: [{ issuer_uri: 'https://token.actions.githubusercontent.com', allowed_audiences: ['https://github.com/my-org'] }] })
  put('google_service_account', 'ci_sa', { account_id: 'gh-ci-runner' })
  put('github_actions_environment_variable', 'staging_sa', { repository: { $ref: ids.infra }, environment: { $ref: ids.staging }, variable_name: 'GCP_SERVICE_ACCOUNT', value: { $ref: ids.ci_sa } })
  put('google_service_account_iam_member', 'ci_sa_wif', { service_account_id: { $ref: ids.ci_sa }, role: 'roles/iam.workloadIdentityUser', member: { $ref: ids.infra } })
  put('google_storage_bucket', 'state', { name: 'gh-tf-state-example-0001', location: 'US' })
  put('google_storage_bucket_iam_member', 'state_rw', { bucket: { $ref: ids.state }, role: 'roles/storage.objectUser', member: { $ref: ids.ci_sa } })
  put('google_storage_bucket_iam_member', 'state_repo', { bucket: { $ref: ids.state }, role: 'roles/storage.objectViewer', member: { $ref: ids.infra } })
  put('google_pubsub_topic', 'deploy_events', {})
  put('google_pubsub_topic_iam_member', 'deploys_pub', { topic: { $ref: ids.deploy_events }, role: 'roles/pubsub.publisher', member: { $ref: ids.ci_sa } })
  put('google_bigquery_dataset', 'audit', { dataset_id: 'gh_audit', location: 'US' })
  put('google_bigquery_dataset_iam_member', 'audit_view', { dataset_id: { $ref: ids.audit }, role: 'roles/bigquery.dataViewer', member: 'group:auditors@example.com' })
  put('google_folder', 'ci_folder', { display_name: 'ci-folder', parent: { $var: 'org_id' } })
  put('google_folder_iam_member', 'ci_folder_view', { folder: { $ref: ids.ci_folder }, role: 'roles/viewer', member: { $ref: ids.ci } })
  put('google_organization_iam_member', 'ci_org_browse', { org_id: { $var: 'org_id' }, role: 'roles/browser', member: { $ref: ids.infra } })
  return { p, ids }
}

/** Gemini Platform pieces the templates do not cover. */
export function aiProject(): { p: Project; ids: Record<string, string> } {
  let p = emptyProject('ai')
  const ids: Record<string, string> = {}
  const put = (type: string, name: string, values: Values) => { const [np, r] = add(p, type, name, values); p = np; ids[name] = r.id }
  put('google_storage_bucket', 'out', { name: 'ai-fixture-out-0001', location: 'US' })
  put('google_service_account', 'sa', { account_id: 'ai-fixture-runner' })
  put('google_vertex_ai_persistent_resource', 'cluster', { name: 'ai-train-cluster', location: 'us-central1', resource_pools: [{ id: 'gpu', machine_spec: [{ machine_type: 'a2-highgpu-1g', accelerator_type: 'NVIDIA_TESLA_A100', accelerator_count: 1 }], replica_count: '1', disk_spec: [{ boot_disk_type: 'pd-ssd', boot_disk_size_gb: 200 }] }] })
  put('google_vertex_ai_custom_job', 'on_cluster', { display_name: 'on-cluster', region: 'us-central1', job_spec: [{ persistent_resource_id: { $ref: ids.cluster }, service_account: { $ref: ids.sa }, worker_pool_specs: [{ replica_count: 1, container_spec: [{ image_uri: 'us-docker.pkg.dev/example/train/job:1', env: [{ name: 'EPOCHS', value: '3' }] }] }] }] })
  put('google_vertex_ai_training_pipeline', 'custom', { display_name: 'custom', model_id: 'custom-model', region: 'us-central1', training_task_definition: 'gs://google-cloud-aiplatform/schema/trainingjob/definition/custom_task_1.0.0.yaml', training_task_inputs: '{"workerPoolSpecs":[]}', model_to_upload: [{ display_name: 'custom', container_spec: [{ image_uri: 'us-docker.pkg.dev/example/serve/model:1', predict_route: '/predict', health_route: '/health' }] }], parent_model: 'projects/example-project/locations/us-central1/models/123' })
  put('google_vertex_ai_deployment_resource_pool', 'shared', { name: 'shared-l4', region: 'us-central1', dedicated_resources: [{ machine_spec: [{ machine_type: 'g2-standard-8', accelerator_type: 'NVIDIA_L4', accelerator_count: 1 }], min_replica_count: 1, max_replica_count: 2 }] })
  put('google_vertex_ai_endpoint_with_model_garden_deployment', 'hf', { hugging_face_model_id: 'Qwen/Qwen2.5-0.5B-Instruct', publisher_model_name: undefined, location: 'us-central1', deploy_config: [{ dedicated_resources: [{ machine_spec: [{ machine_type: 'g2-standard-8', accelerator_type: 'NVIDIA_L4', accelerator_count: 1 }], min_replica_count: 1, spot: true }] }] })
  put('google_vertex_ai_endpoint', 'private', { name: '1234567890', display_name: 'private', location: 'us-central1', private_service_connect_config: [{ enable_private_service_connect: true, project_allowlist: ['example-project'] }], predict_request_response_logging_config: [{ enabled: false }] })
  put('google_vertex_ai_feature_online_store', 'bt', { name: 'ai_bt_store', region: 'us-central1', bigtable: [{ auto_scaling: [{ min_node_count: 1, max_node_count: 3 }] }], dedicated_serving_endpoint: [{ private_service_connect_config: [{ enable_private_service_connect: true }] }] })
  put('google_vertex_ai_feature_online_store_featureview', 'bq_view', { feature_online_store: { $ref: ids.bt }, name: 'bq_view', region: 'us-central1', big_query_source: [{ uri: 'bq://example-project.ml.users', entity_id_columns: ['user_id'] }], sync_config: [{ continuous: true }] })
  put('google_vertex_ai_evaluation_metric', 'from_gcs', { display_name: 'from-gcs', region: 'us-central1', metric: undefined, gcs_uri: 'gs://ai-fixture-out-0001/metrics/helpfulness.json' })
  put('google_vertex_ai_online_evaluator', 'sessions', { agent_resource: 'projects/example-project/locations/us-central1/reasoningEngines/42', region: 'us-central1', cloud_observability: [{ open_telemetry: [{ semconv_version: '1.39.0' }], session_scope: [{ inactivity_trigger: [{ threshold: '900s' }] }] }], config: [{ random_sampling: [{ percentage: 5 }], max_evaluated_samples_per_run: '100' }], metric_sources: [{ metric: '{"predefinedMetricSpec":{"metricSpecName":"multi_turn_task_success_v1"}}' }] })
  put('google_colab_runtime_template', 'cpu', { display_name: 'cpu', location: 'us-central1', idle_shutdown_config: [{ idle_timeout: '1800s' }], software_config: [{ post_startup_script_config: [{ post_startup_script: 'pip install -q pandas', post_startup_script_behavior: 'RUN_ONCE' }] }] })
  put('google_colab_notebook_execution', 'once', { display_name: 'once', location: 'us-central1', gcs_notebook_source: [{ uri: 'gs://ai-fixture-out-0001/nb/train.ipynb' }], notebook_runtime_template_resource_name: { $ref: ids.cpu }, gcs_output_uri: { $ref: ids.out }, service_account: { $ref: ids.sa } })
  put('google_workbench_instance', 'gpu_box', { name: 'ai-gpu-box', location: 'us-central1-a', gce_setup: [{ machine_type: 'n1-standard-8', disable_public_ip: true, accelerator_configs: [{ type: 'NVIDIA_TESLA_T4', core_count: '1' }], boot_disk: [{ disk_type: 'PD_SSD', disk_size_gb: '150' }], vm_image: [{ project: 'cloud-notebooks-managed', family: 'workbench-instances' }], shielded_instance_config: [{ enable_secure_boot: true, enable_vtpm: true, enable_integrity_monitoring: true }] }], enable_deletion_protection: true })
  return { p, ids }
}

/** GKE options the template does not cover: Autopilot, authorized networks, Standard with auto-provisioning. */
export function gkeProject(): { p: Project; ids: Record<string, string> } {
  let p = emptyProject('k8s')
  const ids: Record<string, string> = {}
  const put = (type: string, name: string, values: Values) => { const [np, r] = add(p, type, name, values); p = np; ids[name] = r.id }
  put('google_compute_network', 'vpc', {})
  put('google_compute_subnetwork', 'subnet', { network: { $ref: ids.vpc }, ip_cidr_range: '10.50.0.0/20', region: 'us-central1', private_ip_google_access: true, secondary_ip_range: [{ range_name: 'pods', ip_cidr_range: '10.60.0.0/14' }, { range_name: 'svc', ip_cidr_range: '10.70.0.0/20' }] })
  put('google_compute_router', 'router', { network: { $ref: ids.vpc }, region: 'us-central1' })
  put('google_compute_router_nat', 'nat', { router: { $ref: ids.router }, region: 'us-central1' })
  put('google_service_account', 'nodes', { account_id: 'k8s-nodes-0001' })
  put('google_container_cluster', 'auto', {
    name: 'k8s-auto', location: 'us-central1', enable_autopilot: true, network: { $ref: ids.vpc }, subnetwork: { $ref: ids.subnet },
    ip_allocation_policy: [{ cluster_secondary_range_name: 'pods', services_secondary_range_name: 'svc' }],
    private_cluster_config: [{ enable_private_nodes: true, master_global_access_config: [{ enabled: true }] }],
    master_authorized_networks_config: [{ cidr_blocks: [{ cidr_block: '203.0.113.0/24', display_name: 'office' }] }],
    release_channel: [{ channel: 'STABLE' }],
    cluster_autoscaling: [{ auto_provisioning_defaults: [{ service_account: { $ref: ids.nodes }, oauth_scopes: ['https://www.googleapis.com/auth/cloud-platform'] }] }],
    security_posture_config: [{ mode: 'BASIC', vulnerability_mode: 'VULNERABILITY_BASIC' }],
    binary_authorization: [{ evaluation_mode: 'PROJECT_SINGLETON_POLICY_ENFORCE' }],
    addons_config: [{ gcs_fuse_csi_driver_config: [{ enabled: true }], gke_backup_agent_config: [{ enabled: true }] }],
    fleet: [{ project: { $var: 'project_id' } }],
    resource_labels: { env: 'prod' },
  })
  put('google_container_cluster', 'nap', {
    name: 'k8s-nap', location: 'us-central1', enable_autopilot: false, network: { $ref: ids.vpc }, subnetwork: { $ref: ids.subnet },
    private_cluster_config: [{ enable_private_nodes: true }],
    control_plane_endpoints_config: [{ dns_endpoint_config: [{ allow_external_traffic: false }] }],
    master_authorized_networks_config: [{ cidr_blocks: [{ cidr_block: '10.50.0.0/20' }] }],
    workload_identity_config: [{ workload_pool: { $var: 'project_id' } }],
    release_channel: [{ channel: 'REGULAR' }],
    cluster_autoscaling: [{ enabled: true, autoscaling_profile: 'OPTIMIZE_UTILIZATION', resource_limits: [{ resource_type: 'cpu', minimum: 0, maximum: 64 }, { resource_type: 'memory', minimum: 0, maximum: 256 }], auto_provisioning_defaults: [{ service_account: { $ref: ids.nodes } }] }],
    maintenance_policy: [{ daily_maintenance_window: [{ start_time: '03:00' }] }],
    database_encryption: [{ state: 'DECRYPTED' }],
  })
  return { p, ids }
}

/** AWS pieces the templates do not cover: Transit Gateway, peering, interface endpoint, users and groups. */
export function awsProject(): { p: Project; ids: Record<string, string> } {
  let p = emptyProject('awsx')
  const ids: Record<string, string> = {}
  const put = (type: string, name: string, values: Values) => { const [np, r] = add(p, type, name, values); p = np; ids[name] = r.id }
  put('aws_vpc', 'hub', { cidr_block: '10.10.0.0/16', enable_dns_hostnames: true })
  put('aws_vpc', 'spoke', { cidr_block: '10.20.0.0/16', enable_dns_hostnames: true })
  put('aws_subnet', 'hub_a', { vpc_id: { $ref: ids.hub }, cidr_block: '10.10.1.0/24', availability_zone: 'us-east-1a' })
  put('aws_subnet', 'spoke_a', { vpc_id: { $ref: ids.spoke }, cidr_block: '10.20.1.0/24', availability_zone: 'us-east-1a' })
  put('aws_route_table', 'hub_rt', { vpc_id: { $ref: ids.hub } })
  put('aws_route_table', 'spoke_rt', { vpc_id: { $ref: ids.spoke } })
  put('aws_route_table_association', 'hub_a_rt', { subnet_id: { $ref: ids.hub_a }, route_table_id: { $ref: ids.hub_rt } })
  put('aws_route_table_association', 'spoke_a_rt', { subnet_id: { $ref: ids.spoke_a }, route_table_id: { $ref: ids.spoke_rt } })
  put('aws_ec2_transit_gateway', 'tgw', { description: 'hub', amazon_side_asn: 64600, dns_support: 'enable', default_route_table_association: 'enable', default_route_table_propagation: 'enable' })
  put('aws_ec2_transit_gateway_vpc_attachment', 'hub_attach', { transit_gateway_id: { $ref: ids.tgw }, vpc_id: { $ref: ids.hub }, subnet_ids: [{ $ref: ids.hub_a }] })
  put('aws_route', 'hub_to_spoke', { route_table_id: { $ref: ids.hub_rt }, destination_cidr_block: '10.20.0.0/16', transit_gateway_id: { $ref: ids.tgw } })
  put('aws_vpc_peering_connection', 'peer', { vpc_id: { $ref: ids.hub }, peer_vpc_id: { $ref: ids.spoke }, auto_accept: true })
  put('aws_route', 'spoke_to_hub', { route_table_id: { $ref: ids.spoke_rt }, destination_cidr_block: '10.10.0.0/16', vpc_peering_connection_id: { $ref: ids.peer } })
  put('aws_nat_gateway', 'private_nat', { subnet_id: { $ref: ids.hub_a }, connectivity_type: 'private' })
  put('aws_security_group', 'endpoints', { name: 'awsx-endpoints', description: 'Interface endpoints', vpc_id: { $ref: ids.hub } })
  put('aws_vpc_security_group_ingress_rule', 'endpoints_https', { security_group_id: { $ref: ids.endpoints }, ip_protocol: 'tcp', from_port: 443, to_port: 443, cidr_ipv4: { $ref: ids.hub } })
  put('aws_vpc_security_group_egress_rule', 'endpoints_out', { security_group_id: { $ref: ids.endpoints }, ip_protocol: '-1', cidr_ipv4: '0.0.0.0/0' })
  put('aws_vpc_endpoint', 'ssm', { vpc_id: { $ref: ids.hub }, service_name: 'com.amazonaws.us-east-1.ssm', vpc_endpoint_type: 'Interface', subnet_ids: [{ $ref: ids.hub_a }], security_group_ids: [{ $ref: ids.endpoints }], private_dns_enabled: true })
  put('aws_flow_log', 'spoke_s3', { vpc_id: { $ref: ids.spoke }, traffic_type: 'REJECT', log_destination_type: 's3', log_destination: 'arn:aws:s3:::awsx-flow-logs', max_aggregation_interval: 60 })
  put('aws_iam_role', 'ec2', { name: 'awsx-ec2' })
  put('aws_iam_role_policy_attachment', 'ec2_ssm', { role: { $ref: ids.ec2 }, policy_arn: 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore' })
  put('aws_iam_instance_profile', 'ec2_profile', { name: 'awsx-ec2', role: { $ref: ids.ec2 } })
  put('aws_iam_group', 'readers', { name: 'Readers' })
  put('aws_iam_group_policy_attachment', 'readers_ro', { group: { $ref: ids.readers }, policy_arn: 'arn:aws:iam::aws:policy/ReadOnlyAccess' })
  put('aws_iam_user', 'auditor', { name: 'auditor', force_destroy: true })
  put('aws_iam_user_group_membership', 'auditor_groups', { user: { $ref: ids.auditor }, groups: [{ $ref: ids.readers }] })
  return { p, ids }
}

/** AWS compute and database options the templates do not cover. */
export function awsComputeProject(): { p: Project; ids: Record<string, string> } {
  let p = emptyProject('awsc')
  const ids: Record<string, string> = {}
  const put = (type: string, name: string, values: Values) => { const [np, r] = add(p, type, name, values); p = np; ids[name] = r.id }
  put('aws_vpc', 'main', { cidr_block: '10.30.0.0/16' })
  put('aws_subnet', 'a', { vpc_id: { $ref: ids.main }, cidr_block: '10.30.1.0/24', availability_zone: 'us-east-1a' })
  put('aws_subnet', 'b', { vpc_id: { $ref: ids.main }, cidr_block: '10.30.2.0/24', availability_zone: 'us-east-1b' })
  put('aws_route_table', 'rt', { vpc_id: { $ref: ids.main } })
  put('aws_route_table_association', 'a_rt', { subnet_id: { $ref: ids.a }, route_table_id: { $ref: ids.rt } })
  put('aws_route_table_association', 'b_rt', { subnet_id: { $ref: ids.b }, route_table_id: { $ref: ids.rt } })
  put('aws_security_group', 'sg', { name: 'awsc-sg', description: 'fixture', vpc_id: { $ref: ids.main } })
  put('aws_vpc_security_group_egress_rule', 'sg_out', { security_group_id: { $ref: ids.sg }, ip_protocol: '-1', cidr_ipv4: '0.0.0.0/0' })
  put('aws_iam_role', 'ec2_role', { name: 'awsc-ec2' })
  put('aws_iam_role_policy_attachment', 'ec2_ssm', { role: { $ref: ids.ec2_role }, policy_arn: 'arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore' })
  put('aws_iam_instance_profile', 'ec2_profile', { name: 'awsc-ec2', role: { $ref: ids.ec2_role } })
  put('aws_instance', 'bastion', { ami: 'resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64', instance_type: 't4g.small', subnet_id: { $ref: ids.a }, vpc_security_group_ids: [{ $ref: ids.sg }], iam_instance_profile: { $ref: ids.ec2_profile }, user_data: '#!/bin/bash\necho ${HOME}\n', metadata_options: [{ http_tokens: 'required', http_endpoint: 'enabled', http_put_response_hop_limit: 1 }], root_block_device: [{ volume_type: 'gp3', volume_size: 30, encrypted: true }], credit_specification: [{ cpu_credits: 'standard' }] })
  put('aws_lb', 'nlb', { name: 'awsc-nlb', load_balancer_type: 'network', internal: true, subnets: [{ $ref: ids.a }, { $ref: ids.b }], enable_cross_zone_load_balancing: true })
  put('aws_lb_target_group', 'tcp', { name: 'awsc-tcp', port: 5432, protocol: 'TCP', target_type: 'ip', vpc_id: { $ref: ids.main } })
  put('aws_lb_listener', 'tcp_listener', { load_balancer_arn: { $ref: ids.nlb }, port: 5432, protocol: 'TCP', ssl_policy: undefined, default_action: [{ type: 'forward', target_group_arn: { $ref: ids.tcp } }] })
  put('aws_lb', 'internal_alb', { name: 'awsc-alb', internal: true, subnets: [{ $ref: ids.a }, { $ref: ids.b }], security_groups: [{ $ref: ids.sg }] })
  put('aws_lb_listener', 'not_found', { load_balancer_arn: { $ref: ids.internal_alb }, port: 8080, protocol: 'HTTP', ssl_policy: undefined, default_action: [{ type: 'fixed-response', fixed_response: [{ content_type: 'application/json', status_code: '404', message_body: '{"error":"not found"}' }] }] })
  put('aws_ecr_repository', 'fn_repo', { name: 'awsc/fn', image_tag_mutability: 'IMMUTABLE', image_scanning_configuration: [{ scan_on_push: true }] })
  put('aws_iam_role', 'fn_role', { name: 'awsc-fn', assume_role_policy: JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' }] }) })
  put('aws_iam_role_policy_attachment', 'fn_vpc', { role: { $ref: ids.fn_role }, policy_arn: 'arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole' })
  put('aws_lambda_function', 'fn', { function_name: 'awsc-fn', role: { $ref: ids.fn_role }, package_type: 'Image', runtime: undefined, handler: undefined, image_uri: { $ref: ids.fn_repo }, vpc_config: [{ subnet_ids: [{ $ref: ids.a }, { $ref: ids.b }], security_group_ids: [{ $ref: ids.sg }] }], tracing_config: [{ mode: 'Active' }] })
  put('aws_db_subnet_group', 'db_subnets', { name: 'awsc-db', subnet_ids: [{ $ref: ids.a }, { $ref: ids.b }] })
  put('aws_rds_cluster', 'aurora', { cluster_identifier: 'awsc-aurora', engine: 'aurora-mysql', engine_version: '8.0.mysql_aurora.3.08.0', database_name: 'app', master_username: 'dbadmin', manage_master_user_password: false, master_password: { $var: 'db_password' }, db_subnet_group_name: { $ref: ids.db_subnets }, vpc_security_group_ids: [{ $ref: ids.sg }], serverlessv2_scaling_configuration: [{ min_capacity: 0, max_capacity: 4, seconds_until_auto_pause: 600 }], skip_final_snapshot: false, final_snapshot_identifier: 'awsc-aurora-final' })
  put('aws_rds_cluster_instance', 'aurora_1', { identifier: 'awsc-aurora-1', cluster_identifier: { $ref: ids.aurora }, engine: { $ref: ids.aurora }, instance_class: 'db.serverless' })
  put('aws_rds_cluster_instance', 'aurora_2', { identifier: 'awsc-aurora-2', cluster_identifier: { $ref: ids.aurora }, engine: { $ref: ids.aurora }, instance_class: 'db.serverless', promotion_tier: 1 })
  put('aws_dynamodb_table', 'events', { name: 'awsc-events', billing_mode: 'PROVISIONED', read_capacity: 5, write_capacity: 5, hash_key: 'id', range_key: undefined, attribute: [{ name: 'id', type: 'S' }], point_in_time_recovery: [{ enabled: true }], stream_enabled: true, stream_view_type: 'NEW_IMAGE' })
  put('aws_elasticache_subnet_group', 'cache_subnets', { name: 'awsc-cache', subnet_ids: [{ $ref: ids.a }, { $ref: ids.b }] })
  put('aws_elasticache_replication_group', 'redis', { replication_group_id: 'awsc-redis', description: 'fixture', engine: 'redis', engine_version: '7.1', node_type: 'cache.t4g.micro', num_cache_clusters: 3, automatic_failover_enabled: true, multi_az_enabled: true, subnet_group_name: { $ref: ids.cache_subnets }, security_group_ids: [{ $ref: ids.sg }], at_rest_encryption_enabled: 'true', transit_encryption_enabled: true })
  return { p, ids }
}
