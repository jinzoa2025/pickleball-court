/**
 * DUPR results file. Club directors upload match results on dupr.com (Clubs, Matches, Add Matches, Import Matches via CSV).
 * Every player in the file needs a DUPR ID, so games with a player who has none are left out and listed.
 * The column layout here is PickleHub's best match to DUPR's import; DUPR's own template is downloaded on its import page.
 */
export interface DuprGame { id: string; ended_at: number; ranked: boolean; score_a: number; score_b: number; a: string[]; b: string[] }

export const DUPR_HEAD = ['matchType', 'scoreType', 'event', 'date', 'playerA1', 'playerA1DuprId', 'playerA2', 'playerA2DuprId',
  'playerB1', 'playerB1DuprId', 'playerB2', 'playerB2DuprId', 'teamAGame1', 'teamBGame1']

export interface DuprFile { rows: (string | number)[][]; ready: number; skipped: number; missing: { id: string; games: number }[] }

export function duprFile(games: DuprGame[], name: (id: string) => string, ids: Record<string, string>, opts: { tz?: string; event: string; casual?: boolean }): DuprFile {
  const day = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: opts.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
  const rows: (string | number)[][] = []
  const missing = new Map<string, number>()
  let skipped = 0
  for (const g of [...games].sort((x, y) => x.ended_at - y.ended_at)) {
    // doubles only, with a winner, and ranked unless casual games were asked for
    if (g.a.length !== 2 || g.b.length !== 2 || g.score_a === g.score_b || (!g.ranked && !opts.casual)) continue
    const lacking = [...g.a, ...g.b].filter(p => !ids[p])
    if (lacking.length) { skipped++; for (const p of lacking) missing.set(p, (missing.get(p) ?? 0) + 1); continue }
    const cell = (p: string) => [name(p), ids[p]]
    rows.push(['D', 'SIDEOUT', opts.event, day(g.ended_at), ...cell(g.a[0]), ...cell(g.a[1]), ...cell(g.b[0]), ...cell(g.b[1]), g.score_a, g.score_b])
  }
  return { rows, ready: rows.length, skipped, missing: [...missing].map(([id, games]) => ({ id, games })).sort((x, y) => y.games - x.games) }
}
