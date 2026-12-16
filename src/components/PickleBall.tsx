/** A small pickleball: a lime ball with its holes. Used as a light, playful mark on the Play screen. */
export function PickleBall({ size = 20, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={className}>
      <circle cx="12" cy="12" r="10.5" fill="#D9F35B" stroke="#A9C52F" strokeWidth="1.2" />
      {[[12, 6], [7.2, 9.2], [16.8, 9.2], [12, 12.2], [8.6, 15.4], [15.4, 15.4], [12, 18.4]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="1.35" fill="#8FA826" opacity=".75" />
      ))}
    </svg>
  )
}

/** The ball bounces over a soft shadow, so the Next up row still feels alive without a large picture. */
export function BouncingBall({ size = 22 }: { size?: number }) {
  return (
    <span className="relative inline-flex size-10 shrink-0 items-end justify-center rounded-full bg-lime/10 pb-1.5" aria-hidden>
      <span className="ball-bounce absolute top-1"><PickleBall size={size} /></span>
      <span className="ball-shadow h-1 w-4 rounded-full bg-ink/15" />
    </span>
  )
}
