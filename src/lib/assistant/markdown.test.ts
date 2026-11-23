import { h, type ComponentChildren, type VNode } from 'preact'
import { describe, expect, it } from 'vitest'
import { plainText, renderMarkdown, undash } from './markdown'

// A tiny serializer so the tests read the real element tree the view renders.
function html(n: ComponentChildren): string {
  if (n === null || n === undefined || typeof n === 'boolean') return ''
  if (Array.isArray(n)) return n.map(html).join('')
  if (typeof n !== 'object') return String(n)
  const v = n as VNode<Record<string, unknown>>
  const { children, ...attrs } = v.props
  const a = Object.entries(attrs).map(([k, x]) => ` ${k}="${x}"`).join('')
  return `<${typeof v.type === 'string' ? v.type : 'X'}${a}>${html(children as ComponentChildren)}</${typeof v.type === 'string' ? v.type : 'X'}>`
}
const md = (s: string) => html(renderMarkdown(s, { item: (id) => (id === 'known' ? h('button', null, 'Known place') : id) }))
const EM = String.fromCharCode(0x2014), EN = String.fromCharCode(0x2013)

describe('renderMarkdown', () => {
  it('renders paragraphs, emphasis, code and line breaks', () => {
    expect(md('Hello **bold** and *it* with `x|y`\nnext line\n\nSecond')).toBe(
      '<p>Hello <strong>bold</strong> and <em>it</em> with <code>x|y</code><br></br>next line</p><p>Second</p>')
  })

  it('renders headings and lists, keeping a numbered list start', () => {
    expect(md('## Plan\n- a\n- **b**\n\n3. three\n4. four')).toBe(
      '<h4>Plan</h4><ul><li>a</li><li><strong>b</strong></li></ul><ol start="3"><li>three</li><li>four</li></ol>')
  })

  it('opens http(s) links in a new tab and never makes other schemes into links', () => {
    expect(md('[Tickets](https://l-tike.com/x) and https://example.com/a.')).toBe(
      '<p><a href="https://l-tike.com/x" target="_blank" rel="noopener noreferrer">Tickets</a> and ' +
      '<a href="https://example.com/a" target="_blank" rel="noopener noreferrer">example.com/a</a>.</p>')
    expect(md('[x](javascript:alert(1)) <img src=x onerror=1>')).toBe('<p>[x](javascript:alert(1)) <img src=x onerror=1></p>')
  })

  it('turns [[id]] into the caller\'s chip, or plain text when unknown, even inside bold', () => {
    expect(md('Go to **[[known]]**, not [[nope-1]].')).toBe('<p>Go to <strong><button>Known place</button></strong>, not nope-1.</p>')
  })

  it('renders a simple table without its separator row, and code fences literally', () => {
    expect(md('| Time | Plan |\n|---|:--|\n| 10:00 | **Museum** |')).toBe('<div class="md-table"><table><thead><tr><th>Time</th><th>Plan</th></tr></thead>' +
      '<tbody><tr><td>10:00</td><td><strong>Museum</strong></td></tr></tbody></table></div>')
    expect(md('```\n**not bold**\n```')).toBe('<pre><code>**not bold**</code></pre>')
  })

  it('replaces em and en dashes the model emits', () => {
    expect(undash(`Open 10${EN}18 ${EM} closed Mon`)).toBe('Open 10-18 - closed Mon')
    expect(md(`a${EM}b`)).toBe('<p>a - b</p>')
  })

  it('copies plain text with titles for ids', () => {
    expect(plainText('See **[[known]]** and [[x]]', (id) => (id === 'known' ? 'Known place' : undefined))).toBe('See Known place and x')
  })
})
