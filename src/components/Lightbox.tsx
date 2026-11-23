import { createPortal } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon } from './Icon'
import '../styles/memories.css'

export interface Photo { src: string; caption: string }

/** Full-screen photo viewer: arrows or swipe to step, Escape, backdrop or X to close. */
export function Lightbox({ photos, start = 0, onClose }: { photos: Photo[]; start?: number; onClose: () => void }) {
  const [i, setI] = useState(start)
  const ref = useRef<HTMLDivElement>(null)
  const down = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const n = photos.length
  const go = (d: number) => setI((v) => (v + d + n) % n)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null // give focus back on close
    ref.current?.focus()
    document.body.classList.add('locked')
    return () => { document.body.classList.remove('locked'); opener?.focus?.() }
  }, [])

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose() }
    else if (e.key === 'ArrowLeft') go(-1)
    else if (e.key === 'ArrowRight') go(1)
    else if (e.key === 'Tab') { // keep focus inside the dialog
      const f = [...ref.current!.querySelectorAll<HTMLElement>('button')]
      const at = f.indexOf(document.activeElement as HTMLElement)
      e.preventDefault()
      f[(at + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus()
    }
  }
  const onUp = (e: PointerEvent) => {
    const d = down.current
    down.current = null
    if (!d) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    swiped.current = Math.abs(dx) > 10 || Math.abs(dy) > 10
    if (n > 1 && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1)
  }
  const p = photos[i]

  // On body, so the map's fixed container and the tab bar can't stack above it.
  return createPortal(
    <div class="lightbox" role="dialog" aria-modal="true" aria-label={`Photo ${i + 1} of ${n}`} tabIndex={-1} ref={ref}
      onKeyDown={onKey} onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })} onPointerUp={onUp}
      onPointerCancel={() => (down.current = null)}
      onClick={(e) => e.target === e.currentTarget && !swiped.current && onClose()}>
      <button class="icon-btn lb-close" onClick={onClose} aria-label="Close photo"><Icon name="x" /></button>
      <figure class="lb-fig">
        <img src={p.src} alt={p.caption} draggable={false} />
        <figcaption aria-live="polite">{n > 1 && <span class="lb-count num">{i + 1} / {n}</span>}{p.caption}</figcaption>
      </figure>
      {n > 1 && <>
        <button class="icon-btn lb-prev" onClick={() => go(-1)} aria-label="Previous photo"><Icon name="left" /></button>
        <button class="icon-btn lb-next" onClick={() => go(1)} aria-label="Next photo"><Icon name="right" /></button>
      </>}
    </div>,
    document.body,
  )
}
