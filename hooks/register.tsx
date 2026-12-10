import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Doc } from '../types'

const PANE = 'vellum'
const MEASURE = 88 // the widest line of prose, in cells
const MD = /\.(?:md|markdown|mdx)$/i
const PANEL = '#33333a' // behind a code block: one step up from the pane's dark ground

const doc = atom({ plugin: 'vellum', key: 'doc' } as const, null, {
  shape: 'doc-1',
})

// ---- paths: the module has no Node, so these are by hand ----

const isAbsolute = (path: string) => path.startsWith('/')

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'

const resolve = (base: string, path: string) => {
  const parts: string[] = []
  for (const part of (isAbsolute(path) ? path : `${base}/${path}`).split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '' && part !== '.') parts.push(part)
  }

  return `/${parts.join('/')}`
}

const shown = (path: string, cwd: string) =>
  path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path

const decode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** A link's target as `{ path, fragment }`; the path may be relative or empty. */
const parseTarget = (href: string) => {
  const bare = href.replace(/^file:\/\//, '')
  const hash = bare.indexOf('#')

  return {
    path: decode(hash < 0 ? bare : bare.slice(0, hash)),
    fragment: hash < 0 ? '' : decode(bare.slice(hash + 1)),
  }
}

// ---- markdown: split a file at its headings, outside fences ----

type Block =
  | { kind: 'heading'; level: number; text: string; key: string; slug: string }
  | { kind: 'body'; text: string; key: string }

const slugOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')

const plain = (text: string) =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .trim()

/** A file's frontmatter, the YAML between its opening `---` lines, and the rest. */
const frontmatter = (source: string) => {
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
const pairsOf = (meta: string) => {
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

const split = (source: string): Block[] => {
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

type Item = { level: number; marker: string; isDone: boolean; text: string }

type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'code'; language: string; source: string }
  | { kind: 'list'; items: Item[]; isLoose: boolean }
  | { kind: 'quote'; label: string; text: string }
  | { kind: 'rule' }

const FENCE = /^\s{0,3}(```+|~~~+)/
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const STARTS_BLOCK = /^\s*(?:[-*+]\s|\d+[.)]\s|>|\||<|#{1,6}\s|(?:[-*_]\s*){3,}$|=+\s*$)/

const cellsOf = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map(cell => cell.trim().replace(/\\\|/g, '|'))

/**
 * Joins the lines of a paragraph, a list item or a quote that the file wraps
 * by hand, so the pane wraps them at its own width. Fences, tables, rules and
 * lines that end in a hard break stay as written.
 */
const reflow = (lines: string[]) => {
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

const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const CALLOUTS: Record<string, string> = {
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
const parts = (lines: string[]): Segment[] => {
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
const segments = (source: string): Segment[] => {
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
    found.push({ kind: 'table', head: cellsOf(line), rows })
  }
  flush()

  return found
}

/** Column widths that fit `room`: the widest column gives way first. */
const fit = (natural: number[], room: number) => {
  const widths = natural.slice()
  let over = widths.reduce((sum, width) => sum + width, 0) - room
  while (over > 0) {
    const widest = widths.indexOf(Math.max(...widths))
    if ((widths[widest] ?? 0) <= 6) break
    widths[widest] = (widths[widest] ?? 0) - 1
    over -= 1
  }

  return widths
}

/**
 * Makes a block's links ones a `Markdown` draws and the pane can answer: a
 * relative target becomes a `file:` address, and every markdown file named,
 * as a link or as a bare path, is listed for `pressableLinks`.
 */
const withLinks = (text: string, base: string, self: string) => {
  const pressable = new Set<string>()
  const rewritten = text.replace(
    /\]\(\s*<?([^)\s>]+)>?(\s+"[^"]*")?\s*\)/g,
    (whole, target: string, title: string | undefined) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith('file:')) {
        return whole
      }
      const { path, fragment } = parseTarget(target)
      const file = path === '' ? self : resolve(base, path)
      if (file === '' || !MD.test(file)) return whole
      const href = `file://${encodeURI(file)}${fragment === '' ? '' : `#${encodeURIComponent(fragment)}`}`
      pressable.add(href)

      return `](${href}${title ?? ''})`
    },
  )
  for (const [path] of text.matchAll(/(?:[\w.@~-]+\/)*[\w.@-]+\.(?:md|markdown|mdx)\b/gi)) {
    const file = resolve(base, path)
    pressable.add(path)
    pressable.add(file)
    pressable.add(`file://${encodeURI(file)}`)
  }

  return { text: rewritten, pressableLinks: [...pressable].slice(0, 256) }
}

/** Reads a file into the pane and shows it; `from` is the file left behind. */
const show = async (
  $: EngineInterface,
  path: string,
  fragment: string,
  trail: string[],
) => {
  let text: string
  try {
    text = await $.fs.read(path)
  } catch {
    $.ui.toast(`Vellum: cannot read ${shown(path, await $.session.cwd())}`)

    return false
  }
  await update($, doc, held => ({ path, text, trail, isContentsOpen: false, isMetaHidden: held?.isMetaHidden }))
  await $.ui.open({
    id: PANE,
    title: path.slice(path.lastIndexOf('/') + 1),
    focus: true,
    closeOnEscape: true,
    columns: MEASURE + 4,
  })
  const heading = split(text).find(
    block => block.kind === 'heading' && block.slug === slugOf(fragment),
  )
  await $.ui
    .scroll(
      fragment !== '' && heading !== undefined
        ? { in: PANE, to: { key: heading.key }, block: 'start' }
        : { in: PANE, to: 'start' },
    )
    .catch(() => undefined)

  return true
}

/** Answers a pressed link: finds the file it names and shows it. */
const follow = async (
  $: EngineInterface,
  href: string,
  base: string,
) => {
  const now = await read($, doc)
  const cwd = await $.session.cwd()
  const { path, fragment } = parseTarget(href)
  let file = path === '' ? (now?.path ?? '') : resolve(base, path)
  if (path !== '' && !isAbsolute(path) && base !== cwd) {
    const isThere = await $.fs.stat(file).then(
      found => found.kind === 'file',
      () => false,
    )
    if (!isThere) file = resolve(cwd, path)
  }
  if (file === '') return
  const trail =
    now === null || now.path === file ? (now?.trail ?? []) : [...now.trail, now.path].slice(-50)
  await show($, file, fragment, trail)
}

const LINKS = `# Markdown file links

The person reads markdown files in Vellum, a reading pane that opens when they click a link in your reply. Write every markdown file you mention (.md, .markdown or .mdx) as a markdown link whose target is the file's path, relative to the working directory: [docs/SPEC.md](docs/SPEC.md). Do this each time you name the file, not only the first time, and for every kind of document: a README, a design or plan, a spec, notes, a skill or instruction file. When you create or change a markdown file, name it as a link in your reply, so they can open it. To point at one section, add its heading as a fragment: [the storage section](docs/CORE.md#storage). Never put such a path in backticks or leave it as bare text, since the pane cannot open those. They can also type /vellum and a path.`

export const register: Register = on => {
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)

    return {
      sections: [...composed.sections, { id: 'vellum:links', text: LINKS, scope: 'session' }],
    }
  })

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'vellum',
      description: 'Read a markdown file in the reading pane: /vellum docs/FILE.md',
    })

    return next(e)
  })

  on('command.run', { command: 'vellum' }, async ($, e) => {
    const cwd = await $.session.cwd()
    const asked = e.args.trim()
    const now = await read($, doc)
    if (asked === '' && now !== null) {
      await $.ui.open({ id: PANE, focus: true, closeOnEscape: true, columns: MEASURE + 4 })

      return { text: `Vellum: ${shown(now.path, cwd)}` }
    }
    const file = resolve(cwd, asked === '' ? 'README.md' : asked)
    const isShown = await show($, file, '', now === null ? [] : [...now.trail, now.path])

    return { text: isShown ? `Vellum: ${shown(file, cwd)}` : `Vellum: cannot read ${shown(file, cwd)}` }
  })

  // A reply that names a markdown file: a plain click on the name opens it in
  // the pane. Every other reply is left to the engine.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || !/\.(?:md|markdown|mdx)\b/i.test(e.props.text)) {
      return next(e)
    }
    const cwd = await $.session.cwd()
    const { text, pressableLinks } = withLinks(e.props.text, cwd, '')
    if (pressableLinks.length === 0) return next(e)
    const { Markdown } = $.ui.resolve(e)

    return (
      <Markdown
        key={`reply-${e.requestId}`}
        text={text}
        pressableLinks={pressableLinks}
        onLinkPress={link => follow($, link.href, cwd)}
      />
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Code, Markdown, Text } = $.ui.resolve(e)
    const now = await read($, doc)
    if (now === null) {
      return (
        <Box paddingX={2} paddingY={1}>
          <Text dimColor>No file open. Type /vellum docs/FILE.md, or click a markdown file's name in a reply.</Text>
        </Box>
      )
    }

    const cwd = await $.session.cwd()
    const isTerminal = e.surface === 'terminal'
    const columns = e.props.bodyColumns
    const measure = Math.max(20, Math.min(columns - 4, MEASURE))
    const margin = Math.max(2, Math.floor((columns - measure) / 2))
    const blocks = split(now.text)
    const { meta } = frontmatter(now.text)
    const rows = meta === '' ? null : pairsOf(meta)
    const keyColumns = Math.min(24, Math.max(0, ...(rows ?? []).map(([name]) => name.length)) + 2)
    const headings = blocks.filter(block => block.kind === 'heading')
    const words = now.text.split(/\s+/).filter(word => /\w/.test(word)).length
    const rule = (glyph: string) => (isTerminal ? <Text dimColor>{glyph.repeat(measure)}</Text> : null)
    const set = (change: Partial<Doc>) =>
      update($, doc, held => (held === null ? held : { ...held, ...change }))

    const header = (
      <Box flexDirection="column" paddingX={margin} paddingTop={1}>
        <Box flexDirection="row" justifyContent="space-between" width={measure}>
          <Text dimColor wrap="truncate-start">
            {shown(now.path, cwd)}
          </Text>
          <Text dimColor wrap="clip">
            {' '}
            {words.toLocaleString('en-US')} words · {Math.max(1, Math.round(words / 230))} min
          </Text>
        </Box>
        <Box flexDirection="row" gap={2}>
          {now.trail.length > 0 && (
            <Button
              key="back"
              plain
              hotkey="b"
              label="back"
              onPress={() => show($, now.trail.at(-1) ?? now.path, '', now.trail.slice(0, -1))}
            />
          )}
          {headings.length > 1 && (
            <Button
              key="contents"
              plain
              hotkey="c"
              label={now.isContentsOpen ? 'text' : 'contents'}
              onPress={() => set({ isContentsOpen: !now.isContentsOpen })}
            />
          )}
          {meta !== '' && (
            <Button
              key="meta"
              plain
              hotkey="m"
              label={now.isMetaHidden === true ? 'show meta' : 'hide meta'}
              onPress={() => set({ isMetaHidden: now.isMetaHidden !== true })}
            />
          )}
          <Button
            key="wide"
            plain
            hotkey="f"
            label={e.props.placement === 'full' ? 'beside chat' : 'full width'}
            onPress={() =>
              $.ui.open(
                e.props.placement === 'full'
                  ? { id: PANE, focus: true, closeOnEscape: true, columns: MEASURE + 4 }
                  : { id: PANE, focus: true, closeOnEscape: true, placement: 'full' },
              )
            }
          />
          <Button key="top" plain hotkey="t" label="top" onPress={() => $.ui.scroll({ in: PANE, to: 'start' })} />
          <Button key="reload" plain hotkey="r" label="reload" onPress={() => show($, now.path, '', now.trail)} />
        </Box>
        {rule('─')}
      </Box>
    )

    if (now.isContentsOpen) {
      return (
        <Box flexDirection="column">
          {header}
          <Box flexDirection="column" overflowY="scroll" paddingX={margin} paddingTop={1}>
            {headings.map(heading => (
              <Box paddingLeft={(Math.min(heading.level, 4) - 1) * 2}>
                <Button
                  key={`to-${heading.key}`}
                  plain
                  dimColor={heading.level > 2}
                  label={heading.text}
                  onPress={async () => {
                    await set({ isContentsOpen: false })
                    await $.ui
                      .scroll({ in: PANE, to: { key: heading.key }, block: 'start' })
                      .catch(() => undefined)
                  }}
                />
              </Box>
            ))}
          </Box>
        </Box>
      )
    }

    const base = dirOf(now.path)
    const markdown = (key: string, source: string, isDim = false) => {
      const { text, pressableLinks } = withLinks(source, base, now.path)

      return (
        <Markdown
          key={key}
          text={text}
          dimColor={isDim}
          pressableLinks={pressableLinks}
          onLinkPress={link => follow($, link.href, base)}
        />
      )
    }

    return (
      <Box flexDirection="column">
        {header}
        <Box flexDirection="column" overflowY="scroll" paddingX={margin} paddingBottom={2}>
          {meta !== '' && now.isMetaHidden !== true && rows !== null && (
            <Box key="meta-rows" flexDirection="column" width={measure} marginTop={1}>
              {rows.map(([name, value]) => (
                <Box flexDirection="row">
                  <Box width={keyColumns} flexShrink={0}>
                    <Text dimColor>{name}</Text>
                  </Box>
                  <Box width={Math.max(10, measure - keyColumns)}>
                    <Text>{value}</Text>
                  </Box>
                </Box>
              ))}
            </Box>
          )}
          {meta !== '' && now.isMetaHidden !== true && rows === null && (
            <Box key="meta-yaml" width={measure} marginTop={1} paddingX={2} paddingY={1} backgroundColor={isTerminal ? PANEL : undefined}>
              <Code source={meta} language="yaml" />
            </Box>
          )}
          {blocks.map((block, index) => {
            if (block.kind === 'body') {
              return (
                <Box key={`w${block.key}`} flexDirection="column" width={measure}>
                  {segments(block.text).map((segment, at) => {
                    const key = `${block.key}-${at}`
                    if (segment.kind === 'text') {
                      return <Box marginTop={1}>{markdown(key, segment.text)}</Box>
                    }
                    if (segment.kind === 'rule') {
                      return (
                        <Box marginTop={1} justifyContent="center">
                          <Text dimColor>· · ·</Text>
                        </Box>
                      )
                    }
                    if (segment.kind === 'code') {
                      return (
                        <Box
                          flexDirection="column"
                          marginTop={1}
                          paddingX={2}
                          paddingBottom={1}
                          paddingTop={segment.language === '' ? 1 : 0}
                          backgroundColor={isTerminal ? PANEL : undefined}
                        >
                          {segment.language !== '' && (
                            <Box justifyContent="flex-end">
                              <Text dimColor>{segment.language}</Text>
                            </Box>
                          )}
                          <Code source={segment.source} language={segment.language === '' ? 'text' : segment.language} />
                        </Box>
                      )
                    }
                    if (segment.kind === 'quote') {
                      const tone = CALLOUTS[segment.label.toLowerCase()] ?? 'inactive'

                      return (
                        <Box flexDirection="row" marginTop={1}>
                          <Box width={1} flexShrink={0} backgroundColor={tone} />
                          <Box flexDirection="column" paddingLeft={2} width={measure - 1}>
                            {segment.label !== '' && (
                              <Text weight="bold" color={tone}>
                                {segment.label.charAt(0).toUpperCase() + segment.label.slice(1).toLowerCase()}
                              </Text>
                            )}
                            {segment.text !== '' && markdown(key, segment.text, segment.label === '')}
                          </Box>
                        </Box>
                      )
                    }
                    if (segment.kind === 'list') {
                      const gutter = Math.max(...segment.items.map(item => item.marker.length)) + 1

                      return (
                        <Box flexDirection="column" marginTop={1} rowGap={segment.isLoose ? 1 : 0}>
                          {segment.items.map((item, line) => (
                            <Box flexDirection="row" paddingLeft={item.level * 2}>
                              <Box width={gutter} flexShrink={0}>
                                <Text dimColor={!/\d/.test(item.marker) && !item.isDone} color={item.isDone ? 'success' : /\d/.test(item.marker) ? 'claude' : undefined}>
                                  {item.marker}
                                </Text>
                              </Box>
                              <Box width={Math.max(10, measure - item.level * 2 - gutter)}>
                                {markdown(`${key}-${line}`, item.text, item.isDone)}
                              </Box>
                            </Box>
                          ))}
                        </Box>
                      )
                    }
                    const count = Math.max(segment.head.length, ...segment.rows.map(row => row.length))
                    const all = [segment.head, ...segment.rows]
                    const natural = Array.from({ length: count }, (_, column) =>
                      Math.max(3, ...all.map(row => plain(row[column] ?? '').length)),
                    )
                    const widths = fit(natural, measure - 2 * (count - 1))
                    const isLoose = natural.some((width, column) => width > (widths[column] ?? 0))

                    return (
                      <Box flexDirection="column" marginTop={1}>
                        <Box flexDirection="row" columnGap={2}>
                          {widths.map((width, column) => (
                            <Box width={width} flexShrink={0}>
                              <Text weight="bold">{plain(segment.head[column] ?? '')}</Text>
                            </Box>
                          ))}
                        </Box>
                        {rule('─')}
                        {segment.rows.map((row, line) => (
                          <Box flexDirection="row" columnGap={2} marginTop={isLoose && line > 0 ? 1 : 0}>
                            {widths.map((width, column) => (
                              <Box width={width} flexShrink={0}>
                                {markdown(`${key}-${line}-${column}`, row[column] ?? '')}
                              </Box>
                            ))}
                          </Box>
                        ))}
                      </Box>
                    )
                  })}
                </Box>
              )
            }
            if (block.level === 1) {
              return (
                <Box key={block.key} flexDirection="column" width={measure} marginTop={index === 0 ? 1 : 2}>
                  <Text weight="bold" size="title" color="claude">
                    {block.text}
                  </Text>
                  {isTerminal && <Text color="claude">{'━'.repeat(Math.min(12, measure))}</Text>}
                </Box>
              )
            }
            if (block.level === 2) {
              return (
                <Box key={block.key} flexDirection="column" width={measure} marginTop={2}>
                  {rule('─')}
                  <Text weight="bold" size="heading">
                    {block.text}
                  </Text>
                </Box>
              )
            }

            return (
              <Box key={block.key} width={measure} marginTop={2}>
                <Text weight="bold" italic={block.level > 3} dimColor={block.level > 3}>
                  {block.text}
                </Text>
              </Box>
            )
          })}
        </Box>
      </Box>
    )
  })
}
