import type { ProviderDef, SchemaBlock } from '../types'
import { address } from './address'
import { dnsRecord, dnsZone } from './dns'
import { firewall } from './firewall'
import { globalAddress } from './global-address'
import { instance } from './instance'
import { network } from './network'
import meta from './provider.json'
import { pscEndpoint, pscGoogleApis } from './psc'
import { router } from './router'
import { routerNat } from './router-nat'
import schema from './schema.json'
import { subnetwork } from './subnetwork'
import lockFile from './terraform.lock.hcl?raw'

export const google: ProviderDef = {
  id: 'google',
  name: 'Google Cloud',
  local: 'google',
  source: meta.source,
  version: meta.version,
  terraformVersion: schema.terraformVersion,
  lockFile,
  schema: schema.resources as Record<string, { block: SchemaBlock }>,
  // Dependency order: generated main.tf follows it.
  resources: [network, subnetwork, firewall, address, globalAddress, instance, router, routerNat, pscGoogleApis, pscEndpoint, dnsZone, dnsRecord],
  lanes: [
    { id: 'network', label: { pt: 'Rede', en: 'Network' }, col: 0, band: 0 },
    { id: 'subnet', label: { pt: 'Sub-redes', en: 'Subnets' }, col: 1, band: 0 },
    { id: 'security', label: { pt: 'Firewall', en: 'Firewall' }, col: 1, band: 1 },
    { id: 'compute', label: { pt: 'Computação', en: 'Compute' }, col: 2, band: 0 },
    { id: 'router', label: { pt: 'Cloud Router', en: 'Cloud Router' }, col: 1, band: 2 },
    { id: 'nat', label: { pt: 'Cloud NAT', en: 'Cloud NAT' }, col: 2, band: 2 },
    { id: 'address', label: { pt: 'Endereços IP', en: 'IP addresses' }, col: 1, band: 3 },
    { id: 'psc', label: { pt: 'Private Service Connect', en: 'Private Service Connect' }, col: 2, band: 3 },
    { id: 'dns', label: { pt: 'Zonas DNS', en: 'DNS zones' }, col: 1, band: 4 },
    { id: 'records', label: { pt: 'Registros DNS', en: 'DNS records' }, col: 2, band: 4 },
  ],
  providerArgs: [
    { attr: 'project', var: 'project_id' },
    { attr: 'region', var: 'region' },
    { attr: 'zone', var: 'zone' },
  ],
}
