import { Suspense, useState } from 'react'
import { lazyRetry } from '@/lib/lazyRetry'
import { asset } from '@/lib/format'

const Court3D = lazyRetry(() => import('./Court3D'))

/** True when this device can show the 3D court: WebGL works and the person has not asked for less motion. */
function can3D() {
  if (typeof window === 'undefined' || matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return false
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')) } catch { return false }
}

/** The 3D court, loaded only when needed. Shows the still court picture while loading or when 3D is off. */
export function CourtScene({ className = '', imgClass = '' }: { className?: string; imgClass?: string }) {
  const [ok] = useState(can3D)
  const still = <img src={asset('images/court-hero.webp')} alt="" className={`size-full object-cover ${imgClass}`} />
  if (!ok) return <div className={className}>{still}</div>
  return <div className={className}><Suspense fallback={still}><Court3D className="size-full" /></Suspense></div>
}
