import { isRef, isVar, type BlockItem, type Issue, type ResourceDef } from '../types'
import { descriptionField, LABEL_KEY, nameField, NETWORK_TAG, projectField, target } from './common'

export const MACHINE_TYPES = ['e2-micro', 'e2-small', 'e2-medium', 'e2-standard-2', 'e2-standard-4', 'n2-standard-2', 'n2-standard-4', 'n4-standard-2', 'c4-standard-4', 't2d-standard-1']
export const IMAGES = ['debian-cloud/debian-12', 'debian-cloud/debian-13', 'ubuntu-os-cloud/ubuntu-2404-lts-amd64', 'ubuntu-os-cloud/ubuntu-2204-lts', 'rocky-linux-cloud/rocky-linux-9', 'cos-cloud/cos-stable']

export const instance: ResourceDef = {
  type: 'google_compute_instance',
  label: { pt: 'Máquina virtual', en: 'Virtual machine' },
  short: 'VM',
  description: { pt: 'Instância do Compute Engine ligada a uma sub-rede.', en: 'Compute Engine instance attached to a subnet.' },
  icon: 'vm',
  color: '#f9ab00',
  lane: 'compute',
  prefix: 'vm',
  docs: 'compute_instance',
  group: 'compute',
  fields: [
    nameField({ pt: 'Nome da VM no GCP.', en: 'VM name in GCP.' }),
    { attr: 'machine_type', kind: 'string', label: { pt: 'Tipo de máquina', en: 'Machine type' }, required: true, default: 'e2-small', suggestions: MACHINE_TYPES },
    { attr: 'zone', kind: 'string', label: { pt: 'Zona', en: 'Zone' }, default: { $var: 'zone' }, vars: ['zone'], suggestions: ['us-central1-a', 'us-east1-b', 'southamerica-east1-a', 'europe-west1-b'] },
    {
      attr: 'boot_disk',
      kind: 'block',
      label: { pt: 'Disco de inicialização', en: 'Boot disk' },
      min: 1,
      max: 1,
      fields: [
        {
          attr: 'initialize_params',
          kind: 'block',
          label: { pt: 'Imagem e tamanho', en: 'Image and size' },
          min: 1,
          max: 1,
          fields: [
            { attr: 'image', kind: 'string', label: { pt: 'Imagem', en: 'Image' }, default: 'debian-cloud/debian-12', suggestions: IMAGES, required: true, help: { pt: 'Família (projeto/família) ou imagem específica.', en: 'Family (project/family) or specific image.' } },
            { attr: 'size', kind: 'number', label: { pt: 'Tamanho (GB)', en: 'Size (GB)' }, min: 10, max: 65536, integer: true, default: 20 },
            { attr: 'type', kind: 'enum', label: { pt: 'Tipo de disco', en: 'Disk type' }, options: ['pd-balanced', 'pd-standard', 'pd-ssd', 'hyperdisk-balanced'], default: 'pd-balanced' },
          ],
        },
        { attr: 'auto_delete', kind: 'bool', label: { pt: 'Apagar disco junto com a VM', en: 'Delete disk with the VM' }, advanced: true },
      ],
    },
    {
      attr: 'network_interface',
      kind: 'block',
      label: { pt: 'Interface de rede', en: 'Network interface' },
      min: 1,
      fields: [
        { attr: 'subnetwork', kind: 'ref', label: { pt: 'Sub-rede', en: 'Subnetwork' }, targets: ['google_compute_subnetwork'], output: 'id', autoLink: true },
        { attr: 'network', kind: 'ref', label: { pt: 'Rede VPC', en: 'VPC network' }, targets: ['google_compute_network'], output: 'id', help: { pt: 'Só se não escolher sub-rede (redes em modo automático).', en: 'Only when no subnetwork is chosen (auto-mode networks).' } },
        { attr: 'network_ip', kind: 'string', label: { pt: 'IP interno fixo', en: 'Static internal IP' }, placeholder: '10.10.0.10', advanced: true },
        {
          attr: 'access_config',
          kind: 'block',
          label: { pt: 'IP externo', en: 'External IP' },
          help: { pt: 'Ative para dar um IP público à VM (efêmero ou reservado).', en: 'Enable to give the VM a public IP (ephemeral or reserved).' },
          max: 1,
          fields: [
            { attr: 'nat_ip', kind: 'ref', label: { pt: 'IP externo reservado', en: 'Reserved external IP' }, targets: ['google_compute_address'], output: 'address', help: { pt: 'Vazio = IP efêmero.', en: 'Empty = ephemeral IP.' } },
            { attr: 'network_tier', kind: 'enum', label: { pt: 'Nível de rede', en: 'Network tier' }, options: ['PREMIUM', 'STANDARD'] },
          ],
        },
      ],
    },
    {
      attr: 'attached_disk',
      kind: 'block',
      label: { pt: 'Discos adicionais', en: 'Additional disks' },
      fields: [
        { attr: 'source', kind: 'ref', label: { pt: 'Disco', en: 'Disk' }, targets: ['google_compute_disk'], output: 'self_link', required: true },
        { attr: 'device_name', kind: 'string', label: { pt: 'Nome do dispositivo', en: 'Device name' }, help: { pt: 'Aparece em /dev/disk/by-id/google-<nome>.', en: 'Shows up as /dev/disk/by-id/google-<name>.' }, pattern: { re: '^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$', msg: { pt: 'Padrão RFC 1035.', en: 'RFC 1035 pattern.' } } },
        { attr: 'mode', kind: 'enum', label: { pt: 'Modo', en: 'Mode' }, options: ['READ_WRITE', 'READ_ONLY'] },
      ],
    },
    { attr: 'tags', kind: 'list', label: { pt: 'Tags de rede', en: 'Network tags' }, itemPattern: NETWORK_TAG, help: { pt: 'Usadas pelas regras de firewall (tags de destino).', en: 'Matched by firewall rules (target tags).' } },
    { attr: 'labels', kind: 'map', label: { pt: 'Labels', en: 'Labels' }, keyPattern: LABEL_KEY },
    { attr: 'metadata', kind: 'map', label: { pt: 'Metadados', en: 'Metadata' }, advanced: true, keyPattern: { re: '^[A-Za-z0-9_-]{1,128}$', msg: { pt: 'Letras, números, _ e -.', en: 'Letters, digits, _ and -.' } } },
    { attr: 'metadata_startup_script', kind: 'string', label: { pt: 'Script de inicialização', en: 'Startup script' }, multiline: true, placeholder: '#!/bin/bash\napt-get update' },
    descriptionField,
    {
      attr: 'service_account',
      kind: 'block',
      label: { pt: 'Conta de serviço', en: 'Service account' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'email', kind: 'string', label: { pt: 'E-mail', en: 'Email' }, help: { pt: 'Vazio = conta padrão do Compute Engine.', en: 'Empty = Compute Engine default account.' } },
        { attr: 'scopes', kind: 'list', label: { pt: 'Escopos', en: 'Scopes' }, default: ['cloud-platform'], required: true },
      ],
    },
    {
      attr: 'scheduling',
      kind: 'block',
      label: { pt: 'Agendamento', en: 'Scheduling' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'provisioning_model', kind: 'enum', label: { pt: 'Modelo', en: 'Provisioning model' }, options: ['STANDARD', 'SPOT'] },
        { attr: 'automatic_restart', kind: 'bool', label: { pt: 'Reiniciar automaticamente', en: 'Automatic restart' } },
        { attr: 'on_host_maintenance', kind: 'enum', label: { pt: 'Em manutenção do host', en: 'On host maintenance' }, options: ['MIGRATE', 'TERMINATE'] },
      ],
    },
    {
      attr: 'shielded_instance_config',
      kind: 'block',
      label: { pt: 'VM protegida (Shielded VM)', en: 'Shielded VM' },
      max: 1,
      advanced: true,
      fields: [
        { attr: 'enable_secure_boot', kind: 'bool', label: { pt: 'Inicialização segura', en: 'Secure boot' }, default: true },
        { attr: 'enable_vtpm', kind: 'bool', label: { pt: 'vTPM', en: 'vTPM' }, default: true },
        { attr: 'enable_integrity_monitoring', kind: 'bool', label: { pt: 'Monitoramento de integridade', en: 'Integrity monitoring' }, default: true },
      ],
    },
    { attr: 'allow_stopping_for_update', kind: 'bool', label: { pt: 'Permitir parar para atualizar', en: 'Allow stopping for update' }, advanced: true },
    { attr: 'deletion_protection', kind: 'bool', label: { pt: 'Proteção contra exclusão', en: 'Deletion protection' }, advanced: true },
    projectField,
  ],
  outputs: [
    { name: 'id', expr: 'id', description: { pt: 'ID da VM', en: 'VM ID' } },
    { name: 'internal_ip', expr: 'network_interface[0].network_ip', description: { pt: 'IP interno', en: 'Internal IP' } },
    {
      name: 'external_ip',
      expr: 'network_interface[0].access_config[0].nat_ip',
      description: { pt: 'IP externo', en: 'External IP' },
      when: (v) => !!((v.network_interface as BlockItem[] | undefined)?.[0]?.access_config as BlockItem[] | undefined)?.length,
    },
  ],
  summary: (v) => {
    const nic = (v.network_interface as BlockItem[] | undefined)?.[0]
    const pub = (nic?.access_config as BlockItem[] | undefined)?.length ? ' · IP' : ''
    return `${typeof v.machine_type === 'string' ? v.machine_type : '—'}${pub}`
  },
  validate: (v, ctx) => {
    const out: Omit<Issue, 'resource'>[] = []
    const nics = (v.network_interface as BlockItem[] | undefined) ?? []
    const zone = isVar(v.zone) ? null : typeof v.zone === 'string' && v.zone ? v.zone : null
    nics.forEach((nic, i) => {
      if (!isRef(nic.subnetwork) && !isRef(nic.network)) {
        out.push({ severity: 'error', path: `network_interface.${i}.subnetwork`, msg: { pt: 'Escolha uma sub-rede (ou uma rede VPC).', en: 'Choose a subnetwork (or a VPC network).' } })
      }
      ;((nic.access_config as BlockItem[] | undefined) ?? []).forEach((ac, j) => {
        const ip = target(ctx, ac.nat_ip)
        if (!ip) return
        const path = `network_interface.${i}.access_config.${j}.nat_ip`
        if (ip.values.address_type === 'INTERNAL') out.push({ severity: 'error', path, msg: { pt: `${ip.name} é interno; o IP externo da VM precisa ser EXTERNAL.`, en: `${ip.name} is internal; the VM external IP must be EXTERNAL.` } })
        const region = typeof ip.values.region === 'string' && ip.values.region ? ip.values.region : null
        if (zone && region && !zone.startsWith(region + '-')) out.push({ severity: 'error', path, msg: { pt: `${ip.name} está em ${region}; a VM está em ${zone}.`, en: `${ip.name} is in ${region}; the VM is in ${zone}.` } })
      })
    })
    ;((v.attached_disk as BlockItem[] | undefined) ?? []).forEach((ad, i) => {
      const d = target(ctx, ad.source)
      if (!d) return
      const dz = isVar(d.values.zone) ? 'var.zone' : typeof d.values.zone === 'string' && d.values.zone ? d.values.zone : 'var.zone'
      const vz = isVar(v.zone) ? 'var.zone' : typeof v.zone === 'string' && v.zone ? v.zone : 'var.zone'
      if (dz.startsWith('var.') === vz.startsWith('var.') && dz !== vz) out.push({ severity: 'error', path: `attached_disk.${i}.source`, msg: { pt: `O disco ${d.name} está em ${dz}; a VM está em ${vz}.`, en: `Disk ${d.name} is in ${dz}; the VM is in ${vz}.` } })
      if (ad.mode !== 'READ_ONLY') {
        const other = ctx.resources.find((r) => r.id !== ctx.self.id && r.type === 'google_compute_instance' && ((r.values.attached_disk as BlockItem[] | undefined) ?? []).some((x) => isRef(x.source) && x.source.$ref === d.id && x.mode !== 'READ_ONLY'))
        if (other) out.push({ severity: 'error', path: `attached_disk.${i}.source`, msg: { pt: `O disco ${d.name} já está anexado em modo leitura e escrita à VM ${other.name}.`, en: `Disk ${d.name} is already attached read-write to VM ${other.name}.` } })
      }
    })
    const sched = (v.scheduling as BlockItem[] | undefined)?.[0]
    if (sched?.provisioning_model === 'SPOT' && (sched.automatic_restart === true || sched.on_host_maintenance === 'MIGRATE')) {
      out.push({ severity: 'error', path: 'scheduling.0.provisioning_model', msg: { pt: 'VMs SPOT exigem reinício automático desligado e manutenção TERMINATE.', en: 'SPOT VMs require automatic restart off and TERMINATE on host maintenance.' } })
    }
    const meta = (v.metadata as Record<string, string> | undefined) ?? {}
    if ('startup-script' in meta && v.metadata_startup_script) {
      out.push({ severity: 'error', path: 'metadata_startup_script', msg: { pt: 'Use metadata_startup_script ou metadata["startup-script"], não os dois.', en: 'Use metadata_startup_script or metadata["startup-script"], not both.' } })
    }
    return out
  },
}
