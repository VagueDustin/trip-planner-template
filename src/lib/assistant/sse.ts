// text/event-stream reader for the assistant. EventSource can only GET, so the POST response body
// is read with fetch + ReadableStream and parsed here.

export interface SSEEvent { event: string; data: string }

/** Feed it text chunks in any split; it calls back once per complete event (comments and pings skipped). */
export function sseParser(onEvent: (e: SSEEvent) => void) {
  let buf = '', event = '', data: string[] = []
  const line = (l: string) => {
    if (l === '') {
      if (data.length) onEvent({ event: event || 'message', data: data.join('\n') })
      event = ''; data = []
      return
    }
    if (l.startsWith(':')) return
    const i = l.indexOf(':')
    const field = i < 0 ? l : l.slice(0, i)
    const value = i < 0 ? '' : l.slice(i + 1).replace(/^ /, '')
    if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }
  return (chunk: string) => {
    buf += chunk
    // A trailing \r may be the first half of \r\n: keep it until the next chunk.
    const cut = buf.endsWith('\r') ? buf.length - 1 : buf.length
    const lines = buf.slice(0, cut).split(/\r\n|\r|\n/)
    buf = lines.pop()! + buf.slice(cut)
    lines.forEach(line)
  }
}

/**
 * Read a response body to the end; an event without its closing blank line at EOF is dropped, per spec.
 * `onChunk` hears every chunk, pings included, so the caller can tell a quiet answer from a dead connection.
 */
export async function readSSE(body: ReadableStream<Uint8Array>, onEvent: (e: SSEEvent) => void, onChunk?: () => void) {
  const reader = body.getReader()
  const dec = new TextDecoder()
  const push = sseParser(onEvent)
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      onChunk?.()
      push(dec.decode(value, { stream: true }))
    }
    push(dec.decode())
  } catch (e) {
    reader.cancel().catch(() => {})
    throw e
  }
}
