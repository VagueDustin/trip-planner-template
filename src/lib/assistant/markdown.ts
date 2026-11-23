import { h, type ComponentChildren, type VNode } from 'preact'

// A small, safe Markdown subset for the assistant's answers, built as Preact elements (never innerHTML):
// paragraphs, headings, bullet and numbered lists, simple tables, code, bold, italic, http(s) links that
// open in a new tab, and [[item-id]] references, which the caller turns into chips.

export interface MdOpts { item: (id: string) => ComponentChildren }

// Built from code points so a search-and-replace pass can't corrupt them.
const EM = String.fromCharCode(0x2014), EN = String.fromCharCode(0x2013)
const EM_RE = new RegExp(`\\s*${EM}\\s*`, 'g'), EN_RE = new RegExp(EN, 'g')
/** House style has no em or en dashes: " - " and "-" instead. */
export const undash = (s: string) => s.replace(EM_RE, ' - ').replace(EN_RE, '-')

const ITEM = /\[\[([\w-]{1,120})\]\]/g
/** Plain text for the clipboard: item titles instead of [[ids]], no bold markers. */
export const plainText = (s: string, title: (id: string) => string | undefined) =>
  undash(s).replace(ITEM, (_, id) => title(id) ?? id).replace(/\*\*/g, '')

// Order matters: item refs, code, links and bare URLs before emphasis, so their insides stay literal.
const INLINE = /\[\[([\w-]{1,120})\]\]|`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()[\]]*[^\s<>()[\].,;:!?'"])|\*\*(.+?)\*\*|\*([^*\s](?:[^*\n]*[^*\s])?)\*/g

const link = (href: string, text: ComponentChildren) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text)

function text(s: string): ComponentChildren[] {
  const out: ComponentChildren[] = []
  s.split('\n').forEach((part, i) => { if (i) out.push(h('br', null)); if (part) out.push(part) })
  return out
}

export function inline(s: string, o: MdOpts): ComponentChildren[] {
  const out: ComponentChildren[] = []
  let at = 0
  for (const m of s.matchAll(INLINE)) {
    out.push(...text(s.slice(at, m.index)))
    const [whole, item, code, label, href, url, bold, em] = m
    if (item) out.push(o.item(item))
    else if (code) out.push(h('code', null, code))
    else if (label) out.push(link(href, inline(label, o)))
    else if (url) out.push(link(url, url.replace(/^https?:\/\/(www\.)?/, '')))
    else if (bold) out.push(h('strong', null, inline(bold, o)))
    else if (em) out.push(h('em', null, inline(em, o)))
    else out.push(whole)
    at = m.index + whole.length
  }
  out.push(...text(s.slice(at)))
  return out
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())

/** Render an answer. Unfinished syntax mid-stream simply shows as text until it closes. */
export function renderMarkdown(src: string, o: MdOpts): VNode<any>[] {
  const out: VNode<any>[] = []
  let para: string[] = []
  let list: { ordered: boolean; start: number; items: string[] } | null = null
  let table: string[][] | null = null
  let code: string[] | null = null

  const flush = () => {
    if (para.length) out.push(h('p', null, inline(para.join('\n'), o)))
    if (list) {
      const items = list.items.map((t) => h('li', null, inline(t, o)))
      out.push(list.ordered ? h('ol', list.start !== 1 ? { start: list.start } : null, items) : h('ul', null, items))
    }
    if (table) {
      const [head, ...rows] = table
      out.push(h('div', { class: 'md-table' }, h('table', null,
        h('thead', null, h('tr', null, head.map((c) => h('th', null, inline(c, o))))),
        h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, inline(c, o)))))))))
    }
    para = []; list = null; table = null
  }

  for (const raw of undash(src).replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd()
    if (code) {
      if (/^\s*```/.test(line)) { out.push(h('pre', null, h('code', null, code.join('\n')))); code = null } else code.push(raw)
      continue
    }
    let m: RegExpExecArray | null
    if (/^\s*```/.test(line)) { flush(); code = [] }
    else if (!line.trim()) flush()
    else if ((m = /^(#{1,6})\s+(.+)$/.exec(line))) { flush(); out.push(h(`h${Math.min(m[1].length + 2, 6)}`, null, inline(m[2].replace(/\s*#+$/, ''), o))) }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push(h('hr', null)) }
    else if (/^\s*\|.*\|\s*$/.test(line)) {
      if (!table) { flush(); table = [] }
      if (!/^\s*\|?[\s:|-]+\|?\s*$/.test(line) || !line.includes('-')) table.push(cells(line)) // skip the |---| row
    }
    else if ((m = /^\s*[-*+]\s+(.*)$/.exec(line)) || (m = /^\s*(\d{1,3})[.)]\s+(.*)$/.exec(line))) {
      const ordered = m.length === 3
      if (para.length || table || (list && list.ordered !== ordered)) flush()
      list ??= { ordered, start: ordered ? Number(m[1]) : 1, items: [] }
      list.items.push(m[m.length - 1])
    }
    else if (list && /^\s{2,}\S/.test(raw)) list.items[list.items.length - 1] += '\n' + line.trim()
    else { if (list || table) flush(); para.push(line) }
  }
  if (code) out.push(h('pre', null, h('code', null, code.join('\n'))))
  flush()
  return out
}
