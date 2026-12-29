// The pure markdown and path code of Vellum: no `$`, no engine, so it can be
// tested directly.

export const MD = /\.(?:md|markdown|mdx)$/i

// ---- paths: the module has no Node, so these are by hand ----

export const isAbsolute = (path: string) => path.startsWith('/')

export const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'

export const resolve = (base: string, path: string) => {
  const parts: string[] = []
  for (const part of (isAbsolute(path) ? path : `${base}/${path}`).split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '' && part !== '.') parts.push(part)
  }

  return `/${parts.join('/')}`
}

export const shown = (path: string, cwd: string) =>
  path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path

export const decode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** A link's target as `{ path, fragment }`; the path may be relative or empty. */
export const parseTarget = (href: string) => {
  const bare = href.replace(/^file:\/\//, '')
  const hash = bare.indexOf('#')

  return {
    path: decode(hash < 0 ? bare : bare.slice(0, hash)),
    fragment: hash < 0 ? '' : decode(bare.slice(hash + 1)),
  }
}

// ---- markdown: split a file at its headings, outside fences ----

export type Block =
  | { kind: 'heading'; level: number; text: string; key: string; slug: string }
  | { kind: 'body'; text: string; key: string }

export const slugOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')

export const plain = (text: string) =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .trim()

/** A file's frontmatter, the YAML between its opening `---` lines, and the rest. */
export const frontmatter = (source: string) => {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const end = lines[0]?.trim() === '---' ? lines.findIndex((line, at) => at > 0 && /^(---|\.\.\.)\s*$/.test(line)) : -1

  return end < 0
    ? { meta: '', lines }
    : { meta: lines.slice(1, end).join('\n').trim(), lines: lines.slice(end + 1) }
}

/**
 * Frontmatter as `[key, value]` rows, when it is plain keys with one-line
 * values or lists; `null` for anything deeper, which is drawn as YAML.
 */
export const pairsOf = (meta: string) => {
  const rows: [string, string][] = []
  for (const line of meta.split('\n')) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const pair = /^([\w.-]+):\s*(.*)$/.exec(line)
    const entry = /^\s*-\s+(.*)$/.exec(line)
    const last = rows.at(-1)
    if (pair !== null) {
      if (/^[|>][+-]?$/.test(pair[2] ?? '')) return null
      rows.push([pair[1] ?? '', (pair[2] ?? '').replace(/^\[(.*)\]$/, '$1').replace(/^(["'])(.*)\1$/, '$2')])
    } else if (entry !== null && last !== undefined) {
      last[1] = last[1] === '' ? (entry[1] ?? '') : `${last[1]}, ${entry[1] ?? ''}`
    } else {
      return null
    }
  }

  return rows
}

export const split = (source: string): Block[] => {
  const { lines } = frontmatter(source)

  const blocks: Block[] = []
  let body: string[] = []
  let fence = ''
  const flush = () => {
    const text = body.join('\n').replace(/^\n+|\n+$/g, '')
    if (text !== '') blocks.push({ kind: 'body', text, key: `b${blocks.length}` })
    body = []
  }

  for (const line of lines) {
    const mark = /^\s{0,3}(```+|~~~+)/.exec(line)?.[1]
    if (mark !== undefined) {
      if (fence === '') fence = mark.charAt(0)
      else if (mark.charAt(0) === fence) fence = ''
    }
    const heading = fence === '' ? /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line) : null
    if (heading === null) {
      body.push(line)
      continue
    }
    flush()
    const text = plain(heading[2] ?? '')
    blocks.push({
      kind: 'heading',
      level: (heading[1] ?? '#').length,
      text,
      key: `h${blocks.length}`,
      slug: slugOf(text),
    })
  }
  flush()

  return blocks
}

export type Item = { level: number; marker: string; isDone: boolean; text: string }

export type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'table'; head: string[]; align: ('left' | 'center' | 'right')[]; rows: string[][] }
  | { kind: 'code'; language: string; source: string }
  | { kind: 'list'; items: Item[]; isLoose: boolean }
  | { kind: 'quote'; label: string; text: string }
  | { kind: 'rule' }

export const FENCE = /^\s{0,3}(```+|~~~+)/
export const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
export const STARTS_BLOCK = /^\s*(?:[-*+]\s|\d+[.)]\s|>|\||<|#{1,6}\s|(?:[-*_]\s*){3,}$|=+\s*$)/

export const cellsOf = (line: string) => {
  const parts = line.trim().replace(/^\|/, '').split(/(\\[\\`|]|`+|\|)/)
  const cells: string[] = []
  let cell = ''
  for (let at = 0; at < parts.length; at += 1) {
    const part = parts[at] ?? ''
    if (part === '|') {
      cells.push(cell)
      cell = ''
      continue
    }
    // Only a matching run of backticks closes a code span. An unmatched run is literal.
    const end = part.startsWith('`') ? parts.indexOf(part, at + 1) : -1
    if (end === -1) cell += part
    else {
      cell += parts.slice(at, end + 1).join('')
      at = end
    }
  }
  if (cell !== '' || cells.length === 0) cells.push(cell)

  return cells.map(value => value.trim().replace(/\\\|/g, '|'))
}

/**
 * Joins the lines of a paragraph, a list item or a quote that the file wraps
 * by hand, so the pane wraps them at its own width. Fences, tables, rules and
 * lines that end in a hard break stay as written.
 */
export const reflow = (lines: string[]) => {
  const out: string[] = []
  let fence = ''
  let isOpen = false // the last line of `out` may take more words
  for (const line of lines) {
    const mark = FENCE.exec(line)?.[1]
    if (mark !== undefined || fence !== '') {
      if (mark !== undefined) {
        if (fence === '') fence = mark.charAt(0)
        else if (mark.charAt(0) === fence) fence = ''
      }
      out.push(line)
      isOpen = false
      continue
    }
    const last = out.at(-1) ?? ''
    if (line.trim() === '') {
      out.push(line)
      isOpen = false
      continue
    }
    const isQuoteMore = /^\s*>\s*\S/.test(line) && /^\s*>\s*\S/.test(last)
    if (isOpen && (isQuoteMore || !STARTS_BLOCK.test(line))) {
      out[out.length - 1] = `${last} ${line.replace(/^\s*(?:>\s*)?/, '')}`
    } else {
      // Four spaces after a blank line is code, which takes no words.
      if (!isOpen && /^(?: {4}|\t)/.test(line) && last.trim() === '' && !/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) {
        out.push(line)
        continue
      }
      out.push(line)
    }
    const now = out.at(-1) ?? ''
    isOpen = !/(?: {2}|\\)$/.test(now) && !/^\s*(?:\||<|(?:[-*_]\s*){3,}$|=+\s*$)/.test(now)
  }

  return out
}

export const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
export const CALLOUTS: Record<string, string> = {
  note: 'suggestion',
  tip: 'success',
  important: 'claude',
  warning: 'warning',
  caution: 'error',
}

/**
 * Reflowed lines as the blocks the pane draws itself (code, lists, quotes,
 * rules) and the runs of markdown between them. A list that holds more than
 * one-line items goes to the markdown run, drawn as a reply draws it.
 */
export const parts = (lines: string[]): Segment[] => {
  const found: Segment[] = []
  let run: string[] = []
  const flush = () => {
    const text = run.join('\n').replace(/^\n+|\n+$/g, '')
    if (text !== '') found.push({ kind: 'text', text })
    run = []
  }
  let at = 0
  while (at < lines.length) {
    const line = lines[at] ?? ''
    const mark = FENCE.exec(line)?.[1]
    if (mark !== undefined) {
      const close = new RegExp(`^\\s{0,3}\\${mark.charAt(0)}{${mark.length},}\\s*$`)
      const source: string[] = []
      for (at += 1; at < lines.length && !close.test(lines[at] ?? ''); at += 1) {
        source.push(lines[at] ?? '')
      }
      at += 1
      flush()
      const language = line.trim().slice(mark.length).trim().split(/[\s{,]/)[0] ?? ''
      found.push({ kind: 'code', language, source: source.join('\n') })
      continue
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line) && (lines[at - 1] ?? '').trim() === '') {
      flush()
      found.push({ kind: 'rule' })
      at += 1
      continue
    }
    if (/^\s{0,3}>/.test(line)) {
      const inside: string[] = []
      for (; at < lines.length && /^\s{0,3}>/.test(lines[at] ?? ''); at += 1) {
        inside.push((lines[at] ?? '').replace(/^\s{0,3}>\s?/, ''))
      }
      flush()
      const called = /^\[!(\w+)\]\s*(.*)$/.exec(inside[0] ?? '')
      const label = called !== null && (called[1] ?? '').toLowerCase() in CALLOUTS ? (called[1] ?? '') : ''
      const text = (label === '' ? inside : [called?.[2] ?? '', ...inside.slice(1)]).join('\n').trim()
      found.push({ kind: 'quote', label, text })
      continue
    }
    if (ITEM.test(line)) {
      const raw: string[] = []
      const items: Item[] = []
      const indents: number[] = []
      let isLoose = false
      let isPlain = true
      for (; at < lines.length; at += 1) {
        const here = lines[at] ?? ''
        const item = ITEM.exec(here)
        if (item !== null) {
          const indent = (item[1] ?? '').replace(/\t/g, '    ').length
          while (indents.length > 0 && (indents.at(-1) ?? 0) > indent) indents.pop()
          if (indents.length === 0 || (indents.at(-1) ?? 0) < indent) indents.push(indent)
          const task = /^\[([ xX])\]\s+(.*)$/.exec(item[3] ?? '')
          const bullet = ['•', '◦', '▪'][Math.min(indents.length - 1, 2)] ?? '•'
          items.push({
            level: indents.length - 1,
            marker: task !== null ? (task[1] === ' ' ? '☐' : '☑') : /\d/.test(item[2] ?? '') ? (item[2] ?? '') : bullet,
            isDone: task !== null && task[1] !== ' ',
            text: task !== null ? (task[2] ?? '') : (item[3] ?? ''),
          })
        } else if (here.trim() === '') {
          let next = at + 1
          while (next < lines.length && (lines[next] ?? '').trim() === '') next += 1
          if (!ITEM.test(lines[next] ?? '') && !/^\s{2,}\S/.test(lines[next] ?? '')) break
          isLoose = true
        } else if (/^\s{2,}\S/.test(here)) {
          isPlain = false
        } else {
          break
        }
        raw.push(here)
      }
      if (isPlain) {
        flush()
        found.push({ kind: 'list', items, isLoose })
      } else {
        run.push('', ...raw, '')
      }
      continue
    }
    run.push(line)
    at += 1
  }
  flush()

  return found
}

/** A body's text as the blocks the pane draws, tables among them. */
export const segments = (source: string): Segment[] => {
  const lines = source.split('\n')
  const found: Segment[] = []
  let text: string[] = []
  let fence = ''
  const flush = () => {
    found.push(...parts(reflow(text)))
    text = []
  }
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? ''
    const mark = FENCE.exec(line)?.[1]
    if (mark !== undefined) {
      if (fence === '') fence = mark.charAt(0)
      else if (mark.charAt(0) === fence) fence = ''
    }
    const under = lines[at + 1] ?? ''
    if (fence !== '' || !line.includes('|') || !under.includes('-') || !TABLE_RULE.test(under)) {
      text.push(line)
      continue
    }
    flush()
    const rows: string[][] = []
    at += 2
    for (; at < lines.length && (lines[at] ?? '').includes('|'); at += 1) {
      rows.push(cellsOf(lines[at] ?? ''))
    }
    at -= 1
    const align = cellsOf(under).map(rule =>
      !rule.endsWith(':') ? 'left' : rule.startsWith(':') ? 'center' : 'right',
    )
    found.push({ kind: 'table', head: cellsOf(line), align, rows })
  }
  flush()

  return found
}

/** The widest column gives way first. If the table still cannot fit, draw records instead. */
export const fit = (natural: number[], room: number) => {
  const minimum = natural.reduce((sum, width) => sum + Math.min(width, 6), 0)
  if (minimum > room) return undefined
  const widths = natural.map(width => Math.min(width, room))
  let over = widths.reduce((sum, width) => sum + width, 0) - room
  while (over > 0) {
    const widest = widths.indexOf(Math.max(...widths))
    widths[widest] = (widths[widest] ?? 0) - 1
    over -= 1
  }

  return widths
}

/** A path to a markdown file, with an optional `#fragment`, and nothing else. */
const MD_PATH = /^(?:[\w.@~-]+\/)*[\w.@~-]+\.(?:md|markdown|mdx)(?:#[\w%.-]*)?$/i

/**
 * In one line of prose, each piece that names a markdown file without linking
 * to it: a link (left alone), a URL (left alone), a code span, or a bare path.
 */
const NAMED =
  /(\[[^\]\n]*\]\([^)\n]*\))|(<?[a-z][a-z0-9+.-]*:\/\/[^\s>)]*>?)|`([^`\n]+)`|(?<![\w/.@~-])((?:[\w.@~-]+\/)*[\w.@~-]+\.(?:md|markdown|mdx)(?:#[\w%.-]*)?)(?![\w/-])/gi

/**
 * Makes a block's links ones a `Markdown` draws and the pane can answer: a
 * relative target becomes a `file:` address, and a markdown file named in a
 * code span or as a bare path becomes a link too. The engine draws a path in a
 * code span as a link of its own, which opens its own viewer; only a link
 * written in the markdown reaches `onLinkPress`. Fenced blocks are left alone.
 */
export const withLinks = (text: string, base: string, self: string) => {
  const pressable = new Set<string>()
  const addressOf = (target: string) => {
    const { path, fragment } = parseTarget(target)
    const file = path === '' ? self : resolve(base, path)
    if (file === '' || !MD.test(file)) return null
    const href = `file://${encodeURI(file)}${fragment === '' ? '' : `#${encodeURIComponent(fragment)}`}`
    pressable.add(href)

    return href
  }
  const linked = text.replace(
    /\]\(\s*<?([^)\s>]+)>?(\s+"[^"]*")?\s*\)/g,
    (whole, target: string, title: string | undefined) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith('file:')) {
        return whole
      }
      const href = addressOf(target)

      return href === null ? whole : `](${href}${title ?? ''})`
    },
  )
  let fence = ''
  const lines = linked.split('\n').map(line => {
    const mark = /^\s{0,3}(```+|~~~+)/.exec(line)?.[1]
    if (mark !== undefined) {
      if (fence === '') fence = mark.charAt(0)
      else if (mark.charAt(0) === fence) fence = ''

      return line
    }
    if (fence !== '') return line

    return line.replace(NAMED, (whole, link?: string, url?: string, code?: string, bare?: string) => {
      if (link !== undefined || url !== undefined) return whole
      const path = code ?? bare ?? ''
      if (!MD_PATH.test(path)) return whole
      const href = addressOf(path)

      return href === null ? whole : `[${whole}](${href})`
    })
  })

  return { text: lines.join('\n'), pressableLinks: [...pressable].slice(0, 256) }
}
