import { forwardRef, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, X } from 'lucide-react'
import { divisionOf, rankOf, type Division } from '@/domain/elo'
import { startRank, type StarRank } from '@/domain/stars'
import { initials } from '@/lib/format'
import { photoSrc } from '@/lib/api'
import { asset } from '@/lib/format'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
const VARIANT: Record<Variant, string> = {
  primary: 'btn-primary bg-lime text-on-lime font-semibold hover:brightness-105 shadow-[0_0_18px_rgba(210,248,117,.18)]',
  secondary: 'btn-secondary bg-elev text-ink border border-line hover:border-lime/50',
  ghost: 'text-sub hover:text-ink hover:bg-ink/5',
  danger: 'bg-err-bg text-err border border-err/30 hover:border-err/60',
}
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; size?: 'md' | 'sm' | 'lg' }>(
  function Button({ variant = 'primary', busy, size = 'md', className = '', children, disabled, ...rest }, ref) {
    const sz = size === 'sm' ? 'min-h-9 px-3 text-sm' : size === 'lg' ? 'min-h-13 px-5 text-base' : 'min-h-11 px-4 text-[0.9375rem]'
    return (
      <button ref={ref} {...rest} disabled={disabled || busy}
        className={`inline-flex select-none items-center justify-center gap-2 rounded-[var(--radius-btn)] transition disabled:opacity-45 ${sz} ${VARIANT[variant]} ${className}`}>
        {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}
        {children}
      </button>
    )
  })

export function IconButton({ label, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button aria-label={label} title={label} {...rest}
      className={`inline-flex size-11 shrink-0 items-center justify-center rounded-[var(--radius-btn)] text-sub transition hover:bg-ink/5 hover:text-ink disabled:opacity-40 ${className}`}>
      {children}
    </button>
  )
}

export function Sheet({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  // Keep the latest onClose without re-running the effect. Re-running it on every keystroke moved focus away and back, so the phone keyboard kept hiding.
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current() }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    setTimeout(() => box.current?.querySelector<HTMLElement>('input,select,textarea,button:not([data-close])')?.focus(), 30)
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; prev?.focus?.() }
  }, [open])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center lg:items-center" role="dialog" aria-modal="true" aria-labelledby={id}>
      <div className="fade-in absolute inset-0 bg-black/65 backdrop-blur-[2px]" onClick={onClose} />
      <div ref={box} className={`sheet-in relative flex max-h-[92dvh] w-full flex-col sheet-box rounded-t-[14px] border border-line bg-surf shadow-[var(--shadow-sheet)] lg:rounded-[12px] ${wide ? 'lg:max-w-2xl' : 'lg:max-w-lg'}`}>
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-line lg:hidden" aria-hidden />
        <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-3">
          <h2 id={id} className="display text-[1.375rem]">{title}</h2>
          <IconButton label="Close" data-close onClick={onClose}><X size={20} /></IconButton>
        </div>
        <div className="flex-1 overflow-y-auto px-5 pb-5">{children}</div>
        {/* room under the buttons: the phone's own bar (gesture bar or home line) plus a little space, never flush with the edge */}
        {footer && <div className="flex gap-2 border-t border-line px-5 pt-3 pb-[calc(max(env(safe-area-inset-bottom),0px)+1rem)]">{footer}</div>}
      </div>
    </div>, document.body)
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[0.9375rem] font-semibold text-ink">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-sm text-mute">{hint}</span>}
      {error && <span className="mt-1 block text-sm text-err">{error}</span>}
    </label>
  )
}
const inputCls = 'w-full min-h-12 rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-ink placeholder:text-mute focus:border-lime/70 focus:outline-none'
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className = '', ...p }, ref) {
  return <input ref={ref} {...p} className={`${inputCls} ${className}`} />
})
export function Select({ className = '', children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={`${inputCls} appearance-none bg-[url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%239DB2A3' stroke-width='3'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")] bg-[right_12px_center] bg-no-repeat pr-9 ${className}`}>{children}</select>
}

/** Row of choices that looks like a segmented control. */
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-[var(--radius-btn)] border border-line bg-bg p-1">
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`min-h-9 min-w-0 flex-1 rounded-[4px] px-1 text-[0.8125rem] leading-tight font-medium transition ${value === o.value ? 'bg-elev text-lime shadow-[var(--shadow-glow)]' : 'text-sub hover:text-ink'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full items-center justify-between gap-4 text-left disabled:opacity-50">
      <span><span className="block text-[0.9375rem] text-ink">{label}</span>{hint && <span className="block text-xs text-mute">{hint}</span>}</span>
      <span className={`relative h-7 w-12 shrink-0 rounded-full border transition ${checked ? 'border-lime/60 bg-lime/25' : 'border-line bg-bg'}`}>
        <span className={`absolute top-0.5 size-[22px] rounded-full transition-all ${checked ? 'left-[22px] bg-lime' : 'left-0.5 bg-sub'}`} />
      </span>
    </button>
  )
}

export function Logo({ size = 30 }: { size?: number }) {
  return <img src={asset('brand/logo.svg')} width={size} height={size} alt="" className="shrink-0" />
}

const DIV_COLOR: Record<Division, [string, string]> = {
  Warrior: ['#3A4A40', '#C9D6CD'], Elite: ['#6B4426', '#E8B98A'], Master: ['#4B5663', '#DCE3EA'],
  Grandmaster: ['#6E5512', '#F6D879'], Epic: ['#1E5458', '#9EE9E4'], Legend: ['#3B2E6E', '#CDBEFF'], Mythic: ['#7A1F2B', '#FFC66E'],
}
export function DivisionBadge({ rating, division, rank, size = 'md', provisional, bare }: { rating?: number; division?: Division; rank?: StarRank | null; size?: 'sm' | 'md' | 'lg'; provisional?: boolean; bare?: boolean }) {
  const d = rank?.tier ?? division ?? divisionOf(rating ?? 0)
  const [bg, fg] = DIV_COLOR[d]
  const px = size === 'sm' ? 18 : size === 'lg' ? 44 : 26
  const label = rank ? rank.label : rating != null && division == null ? rankOf(rating).label : d
  return (
    <span className="inline-flex items-center gap-1.5" title={`${label}${provisional ? ' (new rating)' : ''}`}>
      <svg width={px} height={px * 1.15} viewBox="0 0 20 23" aria-hidden>
        <path d="M10 1 18.5 4.2v7.3c0 5-3.7 8.6-8.5 10.5C5.2 20.1 1.5 16.5 1.5 11.5V4.2Z" fill={bg} stroke={fg} strokeWidth="1.4" />
        {d === 'Mythic' ? <path d="M5.2 14.6 4.4 8.4l3.2 2.4L10 6.4l2.4 4.4 3.2-2.4-.8 6.2Z" fill={fg} />
          : d === 'Legend' ? <path d="m10 6.5 3.6 4L10 16l-3.6-5.5Z" fill={fg} />
          : d === 'Warrior' ? <circle cx="10" cy="11" r="3" fill={fg} />
          : <path d="m10 6.2 1.5 3.1 3.4.5-2.5 2.4.6 3.4-3-1.6-3 1.6.6-3.4L5.1 9.8l3.4-.5Z" fill={fg} />}
      </svg>
      {size !== 'sm' && !bare && <span className="text-xs font-semibold" style={{ color: fg }}>{d}{provisional ? ' · P' : ''}</span>}
    </span>
  )
}

/** A player's star rank like a game ladder: the tier badge, its division and its stars. */
export function RankTag({ rank, size = 'sm', center }: { rank?: StarRank | null; size?: 'sm' | 'md' | 'lg'; center?: boolean }) {
  const r = rank ?? startRank()
  const [bg, fg] = DIV_COLOR[r.tier]
  const star = size === 'sm' ? 10 : size === 'md' ? 12 : 14
  return (
    <span className={`rank-ink inline-flex flex-col gap-0.5 ${center ? 'items-center' : 'items-end'}`} style={{ '--rk-d': bg, '--rk-l': fg } as React.CSSProperties}
      title={r.next ? `${r.label} · ${r.stars} of ${r.need} stars` : `${r.label} · ${r.stars} stars`}>
      <span className="inline-flex items-center gap-1">
        <DivisionBadge division={r.tier} size={size === 'lg' ? 'md' : 'sm'} bare />
        <span className={`whitespace-nowrap font-bold leading-none ${size === 'sm' ? 'text-[0.75rem]' : size === 'md' ? 'text-sm' : 'display text-[1.0625rem]'}`}>{r.label}</span>
      </span>
      {r.need
        ? <span className="inline-flex gap-[2px]" aria-label={`${r.stars} of ${r.need} stars`}>
            {Array.from({ length: r.need }, (_, i) => <svg key={i} width={star} height={star} viewBox="0 0 10 10" aria-hidden><path d="m5 .6 1.35 2.8 3.05.42-2.22 2.13.54 3.03L5 7.55 2.28 9l.54-3.03L.6 3.82l3.05-.42Z" fill={i < r.stars ? '#E0A82E' : 'var(--rk-off)'} /></svg>)}
          </span>
        : <span className="tnum text-[0.6875rem] font-bold leading-none text-[#E0A82E]">★ {r.stars}</span>}
    </span>
  )
}

/** Stars toward the next division, and how many wins that takes. */
export function RankProgress({ rank }: { rank?: StarRank | null }) {
  const r = rank ?? startRank()
  if (!r.next) return <p className="relative mt-3 text-xs text-sub">Top tier. Every win is another star.</p>
  const wins = r.need - r.stars + 1
  return (
    <div className="relative mt-3">
      <div className="flex items-center justify-between text-xs"><span className="font-semibold">{r.label} · {r.stars} of {r.need} stars</span><span className="text-sub"><b className="tnum text-ink">{wins}</b> {wins === 1 ? 'win' : 'wins'} to {r.next}</span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-elev"><div className="h-full rounded-full bg-lime" style={{ width: `${Math.max(4, Math.round((r.stars / r.need) * 100))}%` }} /></div>
    </div>
  )
}

export function Avatar({ name, team, size = 36, photo, zoom = true }: { name: string; team?: 'A' | 'B'; size?: number; photo?: string | null; zoom?: boolean }) {
  const bg = team === 'A' ? 'bg-team-a text-team-a-ink' : team === 'B' ? 'bg-team-b text-team-b-ink' : 'bg-elev text-sub'
  const ring = team === 'A' ? 'ring-2 ring-team-a' : team === 'B' ? 'ring-2 ring-team-b' : ''
  const src = usePhoto(photo)
  const [open, setOpen] = useState(false)
  const canZoom = !!src && zoom
  const show = (e: { preventDefault(): void; stopPropagation(): void }) => { e.preventDefault(); e.stopPropagation(); setOpen(true) }
  return (
    <>
      <span aria-hidden={!canZoom} role={canZoom ? 'button' : undefined} tabIndex={canZoom ? 0 : undefined} aria-label={canZoom ? `See ${name}'s photo` : undefined}
        onClick={canZoom ? show : undefined} onKeyDown={canZoom ? e => { if (e.key === 'Enter' || e.key === ' ') show(e) } : undefined}
        className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/10 font-semibold ${bg} ${src ? ring : ''} ${canZoom ? 'cursor-zoom-in transition-transform active:scale-95' : ''}`} style={{ width: size, height: size, fontSize: size * 0.36 }}>
        {initials(name)}
        {src && <img src={src} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />}
      </span>
      {open && src && <PhotoZoom src={src} name={name} onClose={() => setOpen(false)} />}
    </>
  )
}

/** A profile photo, big, over the whole screen. Tap anywhere or press Escape to close. */
function PhotoZoom({ src, name, onClose }: { src: string; name: string; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onClose])
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`${name}'s photo`} onClick={e => { e.preventDefault(); e.stopPropagation(); onClose() }}
      className="fade-in fixed inset-0 z-[80] flex flex-col items-center justify-center gap-4 bg-black/80 p-6 backdrop-blur-sm">
      <img src={src} alt={`${name}'s photo`} className="photo-zoom aspect-square w-[min(82vw,420px)] rounded-[28px] object-cover shadow-2xl ring-4 ring-white/15" />
      <div className="text-center text-lg font-semibold text-white">{name}</div>
      <button type="button" className="flex min-h-11 items-center gap-1.5 rounded-full bg-white/15 px-5 text-sm font-semibold text-white"><X size={16} aria-hidden />Close</button>
    </div>, document.body)
}
function usePhoto(key?: string | null) {
  const first = key ? photoSrc(key) : null
  const [url, setUrl] = useState<string | null>(typeof first === 'string' ? first : null)
  useEffect(() => {
    if (!key) { setUrl(null); return }
    const s = photoSrc(key)
    if (typeof s === 'string') { setUrl(s); return }
    let live = true
    s.then(u => { if (live) setUrl(u) }, () => {})
    return () => { live = false }
  }, [key])
  return key ? url : null
}

export function Empty({ title, body, image, children }: { title: string; body?: string; image?: string; children?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center px-6 py-10 text-center">
      {image && <img src={image} alt="" className="mb-4 h-28 w-28 rounded-full object-cover opacity-90" />}
      <h3 className="display text-2xl">{title}</h3>
      {body && <p className="mt-2 max-w-sm text-sm text-sub">{body}</p>}
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  )
}

export function Stat({ label, value, accent }: { label: string; value: ReactNode; accent?: boolean }) {
  return (
    <div className="card px-3 py-2">
      <div className={`display tnum text-[1.375rem] leading-tight ${accent ? 'text-lime' : ''}`}>{value}</div>
      <div className="mt-0.5 text-[0.625rem] font-medium uppercase tracking-[.08em] text-sub">{label}</div>
    </div>
  )
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2.5 mt-7 flex min-h-9 items-center justify-between gap-3">
      <h2 className="display text-[1.25rem] text-ink">{children}</h2>
      {action}
    </div>
  )
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <div className="flex items-center justify-center gap-2 py-16 text-sub" role="status"><Loader2 className="animate-spin" size={20} />{label}</div>
}
