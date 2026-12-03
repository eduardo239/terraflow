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
