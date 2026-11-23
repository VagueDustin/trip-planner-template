import { useEffect, useState } from 'preact/hooks'

// Short confirmations with an optional action ("Added to Nov 4 · Undo"). Call toast() from anywhere.

interface Toast { id: number; text: string; action?: { label: string; run: () => void } }
const EVENT = 'trip:toast'
let next = 1

export function toast(text: string, action?: Toast['action']) {
  dispatchEvent(new CustomEvent<Toast>(EVENT, { detail: { id: next++, text, action } }))
}

export function Toasts() {
  const [list, setList] = useState<Toast[]>([])
  useEffect(() => {
    const on = (e: Event) => {
      const t = (e as CustomEvent<Toast>).detail
      setList((l) => [...l.slice(-2), t])
      setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), t.action ? 7000 : 4000)
    }
    addEventListener(EVENT, on)
    return () => removeEventListener(EVENT, on)
  }, [])
  if (!list.length) return null
  return (
    <div class="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div class="toast" key={t.id}>
          <span>{t.text}</span>
          {t.action && <button class="btn sm" onClick={() => { t.action!.run(); setList((l) => l.filter((x) => x.id !== t.id)) }}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  )
}
