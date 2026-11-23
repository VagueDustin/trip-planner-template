import { describe, expect, it } from 'vitest'
import { readSSE, sseParser, type SSEEvent } from './sse'

const STREAM = ': ping\n\nevent: text\ndata: {"t":"Hel"}\n\nevent: text\ndata: {"t":"lo"}\n\nevent: status\r\ndata: {"s":"Searching the web: x"}\r\n\r\n' +
  'event: done\ndata: {"content":[],\ndata: "stop_reason":"end_turn"}\n\n'

function parseAll(chunks: string[]) {
  const got: SSEEvent[] = []
  const push = sseParser((e) => got.push(e))
  chunks.forEach(push)
  return got
}

describe('sseParser', () => {
  it('gives the same events however the stream is split, skipping pings', () => {
    const whole = parseAll([STREAM])
    expect(whole.map((e) => e.event)).toEqual(['text', 'text', 'status', 'done'])
    expect(parseAll([...STREAM])).toEqual(whole) // one character at a time, including a \r\n split in half
    expect(JSON.parse(whole[3].data)).toEqual({ content: [], stop_reason: 'end_turn' }) // multi-line data joined with \n
  })

  it('defaults the event name to message and holds an unfinished event', () => {
    expect(parseAll(['data: 1\n\ndata: 2'])).toEqual([{ event: 'message', data: '1' }])
  })
})

describe('readSSE', () => {
  it('reads a byte stream and drops an event cut off at the end', async () => {
    const bytes = new TextEncoder().encode('event: text\ndata: {"t":"日本"}\n\nevent: done\ndata: {"cut":')
    const body = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(bytes.slice(0, 26)); c.enqueue(bytes.slice(26)); c.close() }, // splits inside a multi-byte character
    })
    const got: SSEEvent[] = []
    let chunks = 0
    await readSSE(body, (e) => got.push(e), () => chunks++)
    expect(got).toEqual([{ event: 'text', data: '{"t":"日本"}' }])
    expect(chunks).toBe(2) // every chunk counts as a sign of life, pings included
  })

  it('stops reading when a handler throws', async () => {
    const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new TextEncoder().encode('event: error\ndata: {}\n\n')) } })
    await expect(readSSE(body, () => { throw new Error('boom') })).rejects.toThrow('boom')
  })
})
