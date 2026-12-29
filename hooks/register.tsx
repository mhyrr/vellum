import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Doc } from '../types'

import {
  CALLOUTS,
  dirOf,
  fit,
  frontmatter,
  isAbsolute,
  pairsOf,
  parseTarget,
  plain,
  resolve,
  segments,
  shown,
  slugOf,
  split,
  withLinks,
} from './markdown'

const PANE = 'vellum'
const MEASURE = 88 // the widest line of prose, in cells
const PANEL = '#33333a' // behind a code block: one step up from the pane's dark ground

const doc = atom({ plugin: 'vellum', key: 'doc' } as const, null, {
  shape: 'doc-1',
})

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
                    if (widths === undefined) {
                      const records = segment.rows.length === 0 ? [[]] : segment.rows

                      return (
                        <Box flexDirection="column" marginTop={1}>
                          {records.map((row, line) => (
                            <Box flexDirection="column" marginTop={line === 0 ? 0 : 1}>
                              {natural.map((_, column) => (
                                <Box flexDirection="column">
                                  <Text weight="bold">{plain(segment.head[column] ?? '') || `Column ${column + 1}`}</Text>
                                  {row[column] !== undefined && markdown(`${key}-${line}-${column}`, row[column] ?? '')}
                                </Box>
                              ))}
                            </Box>
                          ))}
                        </Box>
                      )
                    }
                    const positions = { left: 'flex-start', center: 'center', right: 'flex-end' } as const
                    const justify = (column: number) => positions[segment.align[column] ?? 'left']
                    const isLoose = natural.some((width, column) => width > (widths[column] ?? 0))

                    return (
                      <Box flexDirection="column" marginTop={1}>
                        <Box flexDirection="row" columnGap={2}>
                          {widths.map((width, column) => (
                            <Box width={width} flexShrink={0} justifyContent={justify(column)}>
                              <Text weight="bold">{plain(segment.head[column] ?? '')}</Text>
                            </Box>
                          ))}
                        </Box>
                        {rule('─')}
                        {segment.rows.map((row, line) => (
                          <Box flexDirection="row" columnGap={2} marginTop={isLoose && line > 0 ? 1 : 0}>
                            {widths.map((width, column) => (
                              <Box width={width} flexShrink={0} justifyContent={justify(column)}>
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
