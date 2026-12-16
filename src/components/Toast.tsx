import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import { CircleAlert, CircleCheck } from 'lucide-react'

type Kind = 'ok' | 'error'
const Ctx = createContext<{ show: (msg: string, kind?: Kind) => void } | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: string; kind: Kind }[]>([])
  const show = useCallback((msg: string, kind: Kind = 'ok') => {
    const id = Date.now() + Math.random()
    setItems(x => [...x.slice(-2), { id, msg, kind }])
    setTimeout(() => setItems(x => x.filter(i => i.id !== id)), kind === 'error' ? 5200 : 2800)
  }, [])
  const v = useMemo(() => ({ show }), [show])
  return (
    <Ctx.Provider value={v}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-[70] flex flex-col items-center gap-2 px-4 lg:bottom-6" aria-live="polite">
        {items.map(t => (
          <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'}
            className={`sheet-in pointer-events-auto flex max-w-md items-start gap-2 rounded-[var(--radius-card)] border px-3.5 py-2.5 text-sm shadow-lg ${t.kind === 'error' ? 'border-err/40 bg-err-bg text-err' : 'border-lime/40 bg-elev text-ink'}`}>
            {t.kind === 'error' ? <CircleAlert size={18} className="mt-px shrink-0" /> : <CircleCheck size={18} className="mt-px shrink-0 text-lime" />}
            <span>{t.msg}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}
export function useToast() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useToast outside ToastProvider')
  return c
}
