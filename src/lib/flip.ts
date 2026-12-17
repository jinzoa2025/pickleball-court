import { useLayoutEffect, useRef } from 'react'

/**
 * Rows glide to their new place when a list reorders, instead of jumping.
 * Give each row a data-flip key. Skipped when the phone asks for less motion.
 */
export function useFlip<T extends HTMLElement>(dep: unknown) {
  const ref = useRef<T>(null)
  const last = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const next = new Map<string, number>()
    el.querySelectorAll<HTMLElement>('[data-flip]').forEach(n => {
      const k = n.dataset.flip!, top = n.getBoundingClientRect().top
      next.set(k, top)
      const before = last.current.get(k)
      if (!reduce && before !== undefined && Math.abs(before - top) > 2)
        n.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' })
    })
    last.current = next
  }, [dep])
  return ref
}
