import { describe, expect, it } from 'vitest'
import { parseRosterList } from '@/domain/rosterList'

describe('pasted player list', () => {
  it('reads Men and Women groups, drops numbers, and keeps each name once', () => {
    const r = parseRosterList('Men\n\n1.Jair Ligaya\n2. Richard  Presilda\nChristian Baclayo\n\n8.Juvit Espinol\n\n\nWomen\n\n1.Lucille Arlan\n- Elvira Laurena\nVM l Patan\nPatan, Chon\nlucille arlan\n')
    expect(r.players).toEqual([
      { display_name: 'Jair Ligaya', gender: 'male' },
      { display_name: 'Richard Presilda', gender: 'male' },
      { display_name: 'Christian Baclayo', gender: 'male' },
      { display_name: 'Juvit Espinol', gender: 'male' },
      { display_name: 'Lucille Arlan', gender: 'female' },
      { display_name: 'Elvira Laurena', gender: 'female' },
      { display_name: 'VM l Patan', gender: 'female' },
      { display_name: 'Patan, Chon', gender: 'female' },
    ])
    expect(r.repeated).toEqual(['lucille arlan'])
  })
  it('gives no gender to names above the first heading, and accepts other heading words', () => {
    const r = parseRosterList('Ana\nLadies:\n3) Bea\nGENTS\n• Carl')
    expect(r.players.map(p => p.gender)).toEqual(['unspecified', 'female', 'male'])
    expect(parseRosterList('x'.repeat(41)).tooLong).toHaveLength(1)
  })
})
