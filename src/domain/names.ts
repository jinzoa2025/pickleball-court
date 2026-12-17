/** Name words for matching: lower case, no accents or punctuation. "Patan, Chon" and "chon patan" give the same words. */
export function nameWords(s: string): string[] {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean)
}

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i
    for (let j = 1; j <= b.length; j++) {
      const t = d[j]
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = t
    }
  }
  return d[b.length]
}

/**
 * How well two names match: 2 for the same name (any order, case or punctuation), 1 for a close name
 * (one name has all the words of the other, or a small typo), 0 for no match.
 */
export function nameMatch(a: string, b: string): 0 | 1 | 2 {
  const x = nameWords(a), y = nameWords(b)
  if (!x.length || !y.length) return 0
  const sx = [...x].sort().join(' '), sy = [...y].sort().join(' ')
  if (sx === sy) return 2
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  if (short.every(w => long.includes(w))) return 1
  if (Math.min(sx.length, sy.length) >= 6 && editDistance(sx, sy) <= 2) return 1
  return 0
}
