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
