import { useCallback, useSyncExternalStore } from 'react'
import { Moon, Sun, Type } from 'lucide-react'

/** How the app looks on this device: light or dark, normal or bigger text. New phones start light with bigger text. */
export interface Display { theme: 'light' | 'dark'; size: 'normal' | 'large' }
const KEY = 'picklehub.display.v1'
export const DEFAULT_DISPLAY: Display = { theme: 'light', size: 'large' }

function read(): Display {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Display> | null
    return {
      theme: d?.theme === 'dark' ? 'dark' : d?.theme === 'light' ? 'light' : DEFAULT_DISPLAY.theme,
      size: d?.size === 'normal' ? 'normal' : d?.size === 'large' ? 'large' : DEFAULT_DISPLAY.size,
    }
  } catch { return DEFAULT_DISPLAY }
}

let current = read()
const listeners = new Set<() => void>()

/** Puts the look on the page. Called once before the first render, and on every change. */
export function applyDisplay(d: Display = current) {
  const root = document.documentElement
  root.dataset.theme = d.theme
  root.dataset.size = d.size
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', d.theme === 'light' ? '#F4F6F1' : '#060C09')
}

export function useDisplay() {
  const d = useSyncExternalStore(cb => { listeners.add(cb); return () => listeners.delete(cb) }, () => current)
  const set = useCallback((patch: Partial<Display>) => {
    current = { ...current, ...patch }
    try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* private mode: keep it for this visit */ }
    applyDisplay(current)
    listeners.forEach(f => f())
  }, [])
  return [d, set] as const
}

/** Two big choices: the colours, and the text size. */
export function DisplayChoice({ className = '' }: { className?: string }) {
  const [d, set] = useDisplay()
  const opt = (on: boolean) => `flex min-h-14 flex-1 items-center justify-center gap-2 rounded-[var(--radius-card)] border-2 px-3 text-base font-semibold transition ${on ? 'border-lime bg-lime/10 text-lime' : 'border-line text-sub hover:text-ink'}`
  return (
    <section className={`card space-y-4 p-4 ${className}`} aria-label="How the app looks">
      <div>
        <p className="mb-2 text-sm font-semibold text-ink">Colours</p>
        <div className="flex gap-2">
          <button type="button" aria-pressed={d.theme === 'light'} onClick={() => set({ theme: 'light' })} className={opt(d.theme === 'light')}><Sun size={20} aria-hidden />Light</button>
          <button type="button" aria-pressed={d.theme === 'dark'} onClick={() => set({ theme: 'dark' })} className={opt(d.theme === 'dark')}><Moon size={20} aria-hidden />Dark</button>
        </div>
      </div>
      <div>
        <p className="mb-2 text-sm font-semibold text-ink">Text size</p>
        <div className="flex gap-2">
          <button type="button" aria-pressed={d.size === 'normal'} onClick={() => set({ size: 'normal' })} className={opt(d.size === 'normal')}><Type size={16} aria-hidden />Normal</button>
          <button type="button" aria-pressed={d.size === 'large'} onClick={() => set({ size: 'large' })} className={opt(d.size === 'large')}><Type size={24} aria-hidden />Bigger</button>
        </div>
      </div>
    </section>
  )
}
