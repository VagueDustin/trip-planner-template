// Open the assistant with a question from anywhere ("Ask about this place"). The app shell routes
// to #/ask on phones or opens the side dock on laptops; AskView picks the question up.

export const ASK_EVENT = 'trip:ask'
let pending: string | null = null

export function requestAsk(text: string) {
  pending = text
  dispatchEvent(new CustomEvent(ASK_EVENT))
}

/** The question waiting for the assistant, once. */
export function takePendingAsk() {
  const p = pending
  pending = null
  return p
}
