/** Small deterministic PRNG (mulberry32) for tests and demo seeds. */
export function mulberry32(seed: number) {
  let t = seed >>> 0
  return () => {
    t = (t + 0x6d2b79f5) >>> 0
    let r = Math.imul(t ^ (t >>> 15), 1 | t)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}
export function newSeed(): number {
  const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] & 0x7fffffff
}
