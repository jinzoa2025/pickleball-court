/** Reads a pasted list of names, like the ones clubs keep in chat apps.
 *  "Men" / "Women" lines set the gender for the names under them.
 *  Numbers and bullets in front of a name are dropped. A name that is
 *  already in the list is kept once. */
export type ListGender = 'male' | 'female' | 'unspecified'
export type ListedPlayer = { display_name: string; gender: ListGender }
export type ParsedList = { players: ListedPlayer[]; tooLong: string[]; repeated: string[] }

const MEN = /^(men|male|males|boys|gents|guys|mens|men's)$/i
const WOMEN = /^(women|female|females|girls|ladies|womens|women's)$/i
const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

export function parseRosterList(text: string): ParsedList {
  const players: ListedPlayer[] = [], tooLong: string[] = [], repeated: string[] = []
  const seen = new Set<string>()
  let gender: ListGender = 'unspecified'
  for (const raw of text.split(/\r?\n/)) {
    // drop "1.", "1)", "1 -", "-", "*", "•" in front, and tabs or extra spaces
    const line = raw.replace(/^\s*(?:\d+\s*[.)\-:]?|[-*•·])\s*/, '').replace(/\s+/g, ' ').trim()
    if (!line) continue
    const head = line.replace(/[:\-–]+$/, '').trim()
    if (MEN.test(head)) { gender = 'male'; continue }
    if (WOMEN.test(head)) { gender = 'female'; continue }
    if (line.length > 40) { tooLong.push(line); continue }
    const k = key(line)
    if (seen.has(k)) { repeated.push(line); continue }
    seen.add(k)
    players.push({ display_name: line, gender })
  }
  return { players, tooLong, repeated }
}

export { key as listNameKey }
