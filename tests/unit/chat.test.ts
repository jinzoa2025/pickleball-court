import { describe, expect, it } from 'vitest'
import { mergeChat, type ChatList, type ChatMessage } from '../../src/lib/chat'

const msg = (id: string, body: string, at: number, extra: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id, player_id: null, author: 'A', role: 'player', body, created_at: at, mine: false, ...extra })

describe('mergeChat', () => {
  it('adds new messages once, swaps in my sent message, and keeps sending ones last', () => {
    const cur: ChatList = { can_moderate: false, messages: [msg('a', 'hi', 1), msg('tmp1', 'yo', 9, { mine: true, pending: true })] }
    const out = mergeChat(cur, [msg('a', 'hi', 1), msg('b', 'hello', 2), msg('c', 'yo', 3, { mine: true })])
    expect(out.messages.map(m => m.id)).toEqual(['a', 'b', 'c'])
    expect(out.messages.some(m => m.pending)).toBe(false)
    expect(mergeChat(out, [msg('b', 'hello', 2)])).toBe(out)
    const two: ChatList = { ...out, messages: [...out.messages, msg('tmp2', 'later', 9, { mine: true, pending: true })] }
    expect(mergeChat(two, [msg('d', 'from Nikki', 4)]).messages.map(m => m.id)).toEqual(['a', 'b', 'c', 'd', 'tmp2'])
  })
})
