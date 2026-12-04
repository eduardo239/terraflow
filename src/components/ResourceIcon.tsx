import type { CSSProperties, ReactNode } from 'react'
import type { ResourceDef } from '../catalog/types'

/** Stroke glyphs on a 24×24 grid, one per catalog `icon`. */
const G: Record<string, ReactNode> = {
  network: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5Z" /></>,
  subnet: <><rect x="3.5" y="3.5" width="17" height="17" rx="3" /><path d="M3.5 12h17M12 3.5v17" opacity=".7" /><circle cx="7.8" cy="7.8" r="1.2" fill="currentColor" stroke="none" /></>,
  firewall: <><path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z" /><path d="M8.5 10.5h7M8.5 14h7M12 10.5V14" /></>,
  router: <><circle cx="12" cy="12" r="8.5" /><path d="M8 9.5h8l-2-2M16 14.5H8l2 2" /></>,
  nat: <><rect x="3.5" y="7" width="7" height="10" rx="2" /><path d="M10.5 12h9M16.5 9l3 3-3 3" /><path d="M6 10.5h2M6 13.5h2" opacity=".7" /></>,
  address: <><path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11Z" /><path d="M10 7.5v5M12.5 7.5h1.2a1.6 1.6 0 0 1 0 3.2h-1.2V7.5Z" /></>,
  psc: <><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="12" r="2.5" /><path d="M8.5 12h7" /><path d="M12 5.5c2 0 3.5 1.2 3.5 3M12 18.5c-2 0-3.5-1.2-3.5-3" opacity=".7" /></>,
  dns: <><rect x="3.5" y="4" width="17" height="6" rx="1.5" /><rect x="3.5" y="14" width="17" height="6" rx="1.5" /><circle cx="7" cy="7" r="1" fill="currentColor" stroke="none" /><circle cx="7" cy="17" r="1" fill="currentColor" stroke="none" /><path d="M11 7h6M11 17h6" opacity=".7" /></>,
  record: <><path d="M6 3.5h8l4 4v13H6z" /><path d="M14 3.5v4h4M9 12h6M9 15.5h6" opacity=".8" /></>,
  folder: <><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" /></>,
  project: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8 9h8M8 12.5h8M8 16h5" opacity=".75" /></>,
  api: <><path d="M8 7 3.5 12 8 17M16 7l4.5 5-4.5 5" /><path d="M13.5 5.5 10.5 18.5" opacity=".75" /></>,
  share: <><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6" /></>,
  disk: <><ellipse cx="12" cy="6.5" rx="7.5" ry="3" /><path d="M4.5 6.5v11c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-11" /><path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3" opacity=".6" /></>,
  health: <><path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10Z" /><path d="M7 12.5h2.5l1.5-2.5 2 4 1.5-1.5H17" /></>,
  template: <><rect x="4" y="3.5" width="16" height="17" rx="2" strokeDasharray="3 2.2" /><rect x="7.5" y="7" width="9" height="6" rx="1" /><path d="M9 16.5h6" opacity=".7" /></>,
  group: <><rect x="3" y="7" width="12" height="9" rx="1.6" /><path d="M6 4.5h12.5a2 2 0 0 1 2 2v9" /><path d="M9 19.5h3" opacity=".7" /></>,
  bucket: <><path d="M4 6.5h16l-1.8 12.2a2 2 0 0 1-2 1.8H7.8a2 2 0 0 1-2-1.8z" /><ellipse cx="12" cy="6.5" rx="8" ry="2.5" /></>,
  topic: <><path d="M4 9.5v5h3l5 4v-13l-5 4z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" opacity=".75" /></>,
  subscription: <><path d="M4 6.5h16v8.5a2 2 0 0 1-2 2H9l-4 3.5V6.5z" /><path d="M8 10.5h8M8 13.5h5" opacity=".75" /></>,
  event: <><path d="M13 3 5 13.5h6L10 21l8.5-11h-6z" /></>,
  registry: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" /><path d="m4 7.5 8 4.5 8-4.5M12 12v9" opacity=".75" /></>,
  vpn: <><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /><circle cx="12" cy="15.5" r="1.4" fill="currentColor" stroke="none" /></>,
  'vpn-peer': <><rect x="3.5" y="6" width="17" height="11" rx="2" /><path d="M7 21h10M12 17v4" /><path d="M8 11.5h3M14 11.5h2" opacity=".75" /></>,
  tunnel: <><path d="M3 19V12a9 9 0 0 1 18 0v7" /><path d="M7.5 19v-6a4.5 4.5 0 0 1 9 0v6" opacity=".7" /><path d="M3 19h18" /></>,
  bgp: <><circle cx="5.5" cy="12" r="2.5" /><circle cx="18.5" cy="12" r="2.5" /><path d="M8 12h8" /><path d="M12 6v3M12 15v3" opacity=".7" /><path d="m14 10 2 2-2 2" /></>,
  interconnect: <><path d="M4 8h16M4 16h16" /><path d="M8 5v6M16 13v6" /><circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" /><circle cx="16" cy="16" r="1.4" fill="currentColor" stroke="none" /></>,
  policy: <><path d="M6 3.5h9l3.5 3.5v13.5H6z" /><path d="M9 11.5l2 2 4-4" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2" /></>,
  perimeter: <><rect x="3.5" y="3.5" width="17" height="17" rx="3" strokeDasharray="3.2 2.4" /><path d="M12 7.5 8 9.3v3c0 2.4 1.7 4 4 4.9 2.3-.9 4-2.5 4-4.9v-3z" /></>,
  identity: <><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" /></>,
  iam: <><circle cx="9" cy="8.5" r="3" /><path d="M3.5 19c.6-3 2.8-4.7 5.5-4.7 1.3 0 2.5.4 3.4 1.1" /><path d="m14.5 17 2 2 4-4.5" /></>,
  psa: <><rect x="3" y="8" width="6" height="8" rx="1.5" /><rect x="15" y="8" width="6" height="8" rx="1.5" /><path d="M9 10.5h6M9 13.5h6" /></>,
  database: <><ellipse cx="12" cy="5.5" rx="7" ry="2.5" /><path d="M5 5.5v13c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-13" /><path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" opacity=".6" /></>,
  table: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M3.5 14.5h17M10 9.5v10" opacity=".75" /></>,
  dataset: <><path d="M4 7.5a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /><path d="M8 16v-3M11 16v-5M14 16v-2M17 16v-4" opacity=".8" /></>,
  spanner: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5v17" opacity=".6" /><circle cx="12" cy="12" r="3" /></>,
  firestore: <><path d="M12 3c2.5 3.2 5.5 5.8 5.5 10a5.5 5.5 0 0 1-11 0c0-2.4 1-4.1 2.4-5.6.3 1.7 1.2 2.7 2.1 3.1C10.6 7.8 11 5.3 12 3Z" /></>,
  nfs: <><rect x="3.5" y="5" width="17" height="5.5" rx="1.5" /><rect x="3.5" y="13.5" width="17" height="5.5" rx="1.5" /><path d="M7 7.75h.01M7 16.25h.01M11 7.75h6M11 16.25h6" /></>,
  cache: <><path d="M13 3 5.5 13H11l-1 8 7.5-10H12z" /><path d="M3.5 19.5h5M15.5 19.5h5" opacity=".6" /></>,
  alloydb: <><ellipse cx="12" cy="6" rx="7" ry="2.5" /><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6" /><path d="M9 13.5l2 2 4-4" /></>,
  run: <><path d="M5 4.5 19 12 5 19.5z" /><path d="M9 9.5 13.5 12 9 14.5" opacity=".7" /></>,
  job: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="m9 8.5 6 3.5-6 3.5z" /></>,
  function: <><path d="M14.5 4h-1.8a2.7 2.7 0 0 0-2.7 2.5L9 17.5A2.7 2.7 0 0 1 6.3 20H5" /><path d="M7 11h8" /><path d="m15.5 14 4 4M19.5 14l-4 4" opacity=".75" /></>,
  connector: <><circle cx="5.5" cy="12" r="2.5" /><rect x="14.5" y="7" width="6" height="10" rx="1.5" /><path d="M8 12h6.5" strokeDasharray="2 2" /></>,
  repo: <><path d="M6 3.5h11.5v14H7.5A1.5 1.5 0 0 0 6 19z" /><path d="M6 19a1.5 1.5 0 0 0 1.5 1.5h10v-3" /><path d="M9.5 7.5h4" opacity=".7" /></>,
  branch: <><circle cx="7" cy="5.5" r="2" /><circle cx="7" cy="18.5" r="2" /><circle cx="17" cy="8" r="2" /><path d="M7 7.5v9M17 10c0 4-10 2.5-10 6.5" /></>,
  pull: <><circle cx="6.5" cy="5.5" r="2" /><circle cx="6.5" cy="18.5" r="2" /><circle cx="17.5" cy="18.5" r="2" /><path d="M6.5 7.5v9M17.5 16.5V9a3 3 0 0 0-3-3H11" /><path d="m13 4-2 2 2 2" /></>,
  rules: <><path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z" /><circle cx="10" cy="9.5" r="1.3" /><circle cx="10" cy="15.5" r="1.3" /><path d="M10 10.8v3.4M14.5 11c0 2-4.5 1.5-4.5 3.2" opacity=".8" /></>,
  workflow: <><rect x="3.5" y="4" width="7" height="6" rx="1.5" /><rect x="13.5" y="14" width="7" height="6" rx="1.5" /><path d="M7 10v4a3 3 0 0 0 3 3h3.5" /><path d="m12 15 1.5 2-1.5 2" opacity=".8" /></>,
  environment: <><path d="M4 20V9l8-5 8 5v11" /><path d="M9 20v-6h6v6" /><path d="M4 20h16" /></>,
  variable: <><path d="M7 4.5c-2 0-2.5 1-2.5 3v2c0 1.2-.7 2-1.5 2.5.8.5 1.5 1.3 1.5 2.5v2c0 2 .5 3 2.5 3M17 4.5c2 0 2.5 1 2.5 3v2c0 1.2.7 2 1.5 2.5-.8.5-1.5 1.3-1.5 2.5v2c0 2-.5 3-2.5 3" /><path d="m9.5 9 5 6M14.5 9l-5 6" opacity=".8" /></>,
  team: <><circle cx="8.5" cy="8.5" r="2.8" /><circle cx="16.5" cy="9.5" r="2.3" /><path d="M3.5 19c.6-3 2.6-4.6 5-4.6s4.4 1.6 5 4.6M14 14.6c.8-.4 1.6-.6 2.5-.6 2.1 0 3.6 1.4 4 4" /></>,
  federation: <><circle cx="12" cy="12" r="3" /><circle cx="4.5" cy="6" r="1.8" /><circle cx="19.5" cy="6" r="1.8" /><circle cx="12" cy="20.5" r="1.8" /><path d="m6 7 3.6 3M18 7l-3.6 3M12 15v3.7" /></>,
  oidc: <><circle cx="9" cy="12" r="5.5" /><path d="M14.5 12h6M18 12v3M20.5 12v2" /><path d="M9 9.5v5" opacity=".7" /></>,
  gke: <><path d="M12 3.2 19.6 7.6v8.8L12 20.8 4.4 16.4V7.6z" /><circle cx="12" cy="12" r="2.2" /><path d="M12 6.5v3.3M12 14.2v3.3M7.2 9.2l2.9 1.7M13.9 13.1l2.9 1.7M16.8 9.2l-2.9 1.7M10.1 13.1l-2.9 1.7" opacity=".8" /></>,
  cdn: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5" opacity=".6" /><circle cx="5" cy="6" r="1.6" fill="currentColor" stroke="none" /><circle cx="19" cy="6" r="1.6" fill="currentColor" stroke="none" /><circle cx="19" cy="18" r="1.6" fill="currentColor" stroke="none" /></>,
  queue: <><rect x="3" y="8" width="4" height="8" rx="1" /><rect x="8.5" y="8" width="4" height="8" rx="1" /><rect x="14" y="8" width="4" height="8" rx="1" opacity=".6" /><path d="M19 12h2.5M20.5 10.5 22 12l-1.5 1.5" /></>,
  cert: <><rect x="3.5" y="4" width="17" height="12" rx="2" /><path d="M7 8h6M7 11h4" opacity=".75" /><circle cx="16" cy="15" r="2.6" /><path d="m14.5 17.3-.8 3.7 2.3-1.2 2.3 1.2-.8-3.7" /></>,
  alarm: <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /><path d="M3.5 7.5 5.5 5M20.5 7.5 18.5 5" opacity=".7" /></>,
  vm: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /><path d="M7 8h4M7 11h7" opacity=".7" /></>,
}

export function ResourceIcon({ def, size = 32 }: { def: Pick<ResourceDef, 'icon' | 'color'>; size?: number }) {
  return (
    <span className="kind-icon" style={{ width: size, height: size, '--kc': def.color } as CSSProperties} aria-hidden>
      <svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {G[def.icon] ?? <circle cx="12" cy="12" r="7" />}
      </svg>
    </span>
  )
}

export function HealthDot({ health }: { health: 'ok' | 'warn' | 'bad' }) {
  return <span className={`hdot h-${health}`} aria-hidden />
}
