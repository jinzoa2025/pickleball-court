/** A short burst of lime and white confetti over the page. Skipped when the phone asks for less motion. */
export function confetti({ x = 0.5, y = 0.35, count = 110 }: { x?: number; y?: number; count?: number } = {}) {
  if (typeof window === 'undefined' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const c = document.createElement('canvas')
  const dpr = Math.min(2, devicePixelRatio || 1)
  c.width = innerWidth * dpr; c.height = innerHeight * dpr
  Object.assign(c.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '80' })
  c.setAttribute('aria-hidden', 'true')
  document.body.appendChild(c)
  const g = c.getContext('2d')!
  const colors = ['#D2F875', '#B6E85A', '#F4FFD9', '#7FE3C3', '#FFD25E']
  const ps = Array.from({ length: count }, () => {
    const a = Math.random() * Math.PI * 2, v = 6 + Math.random() * 9
    return { x: x * c.width, y: y * c.height, vx: Math.cos(a) * v * dpr, vy: (Math.sin(a) * v - 6) * dpr, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4,
      w: (5 + Math.random() * 6) * dpr, h: (3 + Math.random() * 4) * dpr, color: colors[(Math.random() * colors.length) | 0], round: Math.random() < 0.3 }
  })
  const start = performance.now()
  const frame = (t: number) => {
    const k = (t - start) / 1700
    g.clearRect(0, 0, c.width, c.height)
    for (const p of ps) {
      p.vy += 0.32 * dpr; p.vx *= 0.985; p.vy *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr
      g.save(); g.globalAlpha = Math.max(0, 1 - k * k); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.color
      if (p.round) { g.beginPath(); g.arc(0, 0, p.h / 1.4, 0, Math.PI * 2); g.fill() } else g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)) + dpr)
      g.restore()
    }
    if (k < 1) requestAnimationFrame(frame); else c.remove()
  }
  requestAnimationFrame(frame)
}
