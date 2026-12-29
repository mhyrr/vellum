import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { SECOND, TOUR } from './tour.fixture'

const PANE = {
  plugin: 'vellum',
  component: 'Pane',
  requestId: 'vellum',
  surface: 'terminal',
  props: {
    title: 'A.md',
    isFocused: true,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const FILES: Record<string, string> = {
  '/work/demo/tour.md': TOUR,
  '/work/demo/second.md': SECOND,
  '/work/docs/A.md': [
    '---',
    'status: draft',
    'tags:',
    '  - one',
    '  - two',
    '---',
    '# Alpha',
    '',
    'See [the other](B.md#second-part).',
    '',
    '## Details',
    '',
    'More.',
    '',
    '### Fine print',
  ].join('\n'),
  '/work/docs/C.md': [
    '# Blocks',
    '',
    'A line',
    'the file wraps by hand.',
    '',
    '- one item',
    '  that goes on',
    '  - inner',
    '- [x] done',
    '',
    '| What | Where | Why |',
    '|---|---|---|',
    '| a feed | `feed.xml` |',
    '',
    '```sh',
    'echo hi',
    '```',
    '',
    '> [!WARNING]',
    '> Mind the gap.',
    '',
    '---',
    '',
    'End.',
  ].join('\n'),
  '/work/docs/B.md': '---\nstatus: final\n---\n# Beta\n\nText.\n\n## Second part\n\nEnd.',
  '/work/docs/table.md': [
    '| Project | Language | Amount |',
    '| :--- | :---: | ---: |',
    '| First | `a|b` | 12 |',
    '| Second | Java | 34 |',
  ].join('\n'),
}

/** What the engine was asked to do, as the hooks below record it. */
type Seen = { opened: string[]; toasts: string[] }

/** Stands in for the engine beneath the mod: a working folder of FILES. */
const engine = async ($: Engine, on: On): Promise<Seen> => {
  const seen: Seen = { opened: [], toasts: [] }
  on('command.register', () => ({ value: { command: 'vellum' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/work' }))
  on('ui.open', (_, e) => {
    seen.opened.push(e.title ?? '')

    return { value: { isPlaced: true } }
  })
  // The kit has no layout, so a plugin's `$.ui.scroll` to a heading never
  // reaches this hook; where a link lands is checked on screen, not here.
  on('ui.scroll', () => ({}))
  on('ui.toast', (_, e, next) => {
    seen.toasts.push(e.text)

    return next(e)
  })
  on('fs.read', (_, e) => {
    const text = FILES[e.path]
    if (text === undefined) throw new Error('ENOENT')

    return { value: text }
  })
  on('fs.stat', (_, e) => {
    if (FILES[e.path] === undefined) throw new Error('ENOENT')

    return { value: { kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false } }
  })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })

  return seen
}

const vellum = ($: Engine, args: string) =>
  $.command.run({
    command: 'vellum',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 120 },
  })

test('the command opens a file in the pane', async ($, on) => {
  const seen = await engine($, on)
  expect(await vellum($, 'docs/A.md')).toEqual({ text: 'Vellum: docs/A.md' })
  expect(seen.opened).toEqual(['A.md'])

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /^Alpha$/ }))?.text).toBe('Alpha')
  expect((await ui.find({ type: 'Text', text: /^Details$/ }))?.text).toBe('Details')
  expect((await ui.find({ type: 'Text', text: /docs\/A\.md/ }))?.text).toBe('docs/A.md')
  await ui.unmount()
})

test('a missing file shows a toast and does not open the pane', async ($, on) => {
  const seen = await engine($, on)
  expect(await vellum($, 'docs/missing.md')).toEqual({ text: 'Vellum: cannot read docs/missing.md' })
  expect(seen.toasts).toEqual(['Vellum: cannot read docs/missing.md'])
  expect(seen.opened).toEqual([])
})

test('a pressed link opens the next file, and back returns', async ($, on) => {
  const seen = await engine($, on)
  await vellum($, 'docs/A.md')
  const ui = await $.ui.mount(PANE)
  // No trail yet, so no back button.
  expect(await ui.find({ type: 'Button', key: 'back' })).toBeUndefined()
  const body = await ui.find({ type: 'Markdown', text: /the other/ })
  expect(body?.text).toBe('See [the other](file:///work/docs/B.md#second-part).')
  await ui.press({ key: body?.key ?? '', link: { href: 'file:///work/docs/B.md#second-part' } })
  expect(seen.opened).toEqual(['A.md', 'B.md'])
  await ui.unmount()

  const next = await $.ui.mount(PANE)
  expect((await next.find({ type: 'Text', text: /^Beta$/ }))?.text).toBe('Beta')
  expect((await next.find({ type: 'Button', key: 'back' }))?.props.hotkey).toBe('b')
  await next.press({ key: 'back' })
  expect(seen.opened).toEqual(['A.md', 'B.md', 'A.md'])
  await next.unmount()

  const back = await $.ui.mount(PANE)
  expect((await back.find({ type: 'Text', text: /^Alpha$/ }))?.text).toBe('Alpha')
  expect(await back.find({ type: 'Button', key: 'back' })).toBeUndefined()
  await back.unmount()
})

test('`m` hides the frontmatter, and it stays hidden in the next file', async ($, on) => {
  await engine($, on)
  await vellum($, 'docs/A.md')
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /^draft$/ }))?.text).toBe('draft')
  expect((await ui.find({ type: 'Text', text: /^one, two$/ }))?.text).toBe('one, two')
  const meta = await ui.find({ type: 'Button', key: 'meta' })
  expect(meta?.props.hotkey).toBe('m')
  expect(meta?.props.label).toBe('hide meta')
  await ui.press({ key: 'meta' })
  await ui.unmount()

  const hidden = await $.ui.mount(PANE)
  expect(await hidden.find({ type: 'Text', text: /^draft$/ })).toBeUndefined()
  expect((await hidden.find({ type: 'Button', key: 'meta' }))?.props.label).toBe('show meta')
  const body = await hidden.find({ type: 'Markdown', text: /the other/ })
  await hidden.press({ key: body?.key ?? '', link: { href: 'file:///work/docs/B.md#second-part' } })
  await hidden.unmount()

  const next = await $.ui.mount(PANE)
  expect((await next.find({ type: 'Text', text: /^Beta$/ }))?.text).toBe('Beta')
  expect(await next.find({ type: 'Text', text: /^final$/ })).toBeUndefined()
  await next.press({ key: 'meta' })
  await next.unmount()

  const shownAgain = await $.ui.mount(PANE)
  expect((await shownAgain.find({ type: 'Text', text: /^final$/ }))?.text).toBe('final')
  await shownAgain.unmount()
})

test('`c` lists the headings, and picking one closes the list', async ($, on) => {
  await engine($, on)
  await vellum($, 'docs/A.md')
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Button', key: 'contents' }))?.props.hotkey).toBe('c')
  await ui.press({ key: 'contents' })
  await ui.unmount()

  const contents = await $.ui.mount(PANE)
  const picks = await contents.findAll({ type: 'Button' })
  expect(picks.filter(pick => pick.key?.startsWith('to-')).map(pick => pick.text)).toEqual([
    'Alpha',
    'Details',
    'Fine print',
  ])
  // The body is not drawn while the list is open.
  expect(await contents.find({ type: 'Markdown', text: /More\./ })).toBeUndefined()
  await contents.press({ key: 'to-h4' })
  await contents.unmount()

  const text = await $.ui.mount(PANE)
  expect((await text.find({ type: 'Markdown', text: /More\./ }))?.text).toBe('More.')
  await text.unmount()
})

test('the table aligns headings and values alike and keeps code intact', async ($, on) => {
  await engine($, on)
  await vellum($, 'docs/table.md')
  const ui = await $.ui.mount(PANE)
  const cells = (await ui.findAll({ type: 'Box' })).filter(cell => cell.props.flexShrink === 0)
  const align = ['flex-start', 'center', 'flex-end']
  expect(cells.map(cell => cell.props.justifyContent)).toEqual([...align, ...align, ...align])
  expect((await ui.find({ type: 'Markdown', text: /a\|b/ }))?.text).toBe('`a|b`')
  await ui.unmount()
})

test('a narrow pane draws one labelled record per row', async ($, on) => {
  await engine($, on)
  await vellum($, 'docs/table.md')
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 24 } })
  expect((await ui.findAll({ type: 'Text', text: /^Project$/ })).length).toBe(2)
  expect((await ui.findAll({ type: 'Text', text: /^Amount$/ })).length).toBe(2)
  const values = await ui.findAll({ type: 'Markdown' })
  expect(values.map(value => value.text)).toEqual(['First', '`a|b`', '12', 'Second', 'Java', '34'])
  await ui.unmount()
})

test('the pane draws each kind of block itself', async ($, on) => {
  await engine($, on)
  await vellum($, 'docs/C.md')
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Markdown', text: /A line/ }))?.text).toBe('A line the file wraps by hand.')
  // A list: a marker per item, a bullet per level, a box for a task.
  expect((await ui.find({ type: 'Markdown', text: /one item/ }))?.text).toBe('one item that goes on')
  expect((await ui.findAll({ type: 'Text', text: /^•$/ })).length).toBe(1)
  expect((await ui.findAll({ type: 'Text', text: /^◦$/ })).length).toBe(1)
  expect((await ui.findAll({ type: 'Text', text: /^☑$/ })).length).toBe(1)
  // A table: a bold head, and a short row drawn without its missing cell.
  const head = await ui.find({ type: 'Text', text: /^Why$/ })
  expect(head?.props.weight).toBe('bold')
  expect((await ui.find({ type: 'Markdown', text: /feed\.xml/ }))?.text).toBe('`feed.xml`')
  // Code in its panel, with the language named.
  expect((await ui.find({ type: 'Code' }))?.props.language).toBe('sh')
  expect((await ui.find({ type: 'Text', text: /^sh$/ }))?.text).toBe('sh')
  // A callout's label, and a rule.
  expect((await ui.find({ type: 'Text', text: /^Warning$/ }))?.props.color).toBe('warning')
  expect((await ui.find({ type: 'Markdown', text: /Mind/ }))?.text).toBe('Mind the gap.')
  expect(await ui.find({ type: 'Text', text: /· · ·/ })).toBeDefined()
  await ui.unmount()
})

test('the tour opens, and its last link opens the second page', async ($, on) => {
  const seen = await engine($, on)
  await vellum($, 'demo/tour.md')
  const ui = await $.ui.mount(PANE)
  // The title shows twice: in the frontmatter rows, and as the H1 in the accent colour.
  const titles = await ui.findAll({ type: 'Text', text: /^A tour of Vellum$/ })
  expect(titles.map(title => title.props.color)).toEqual([undefined, 'claude'])
  const labels = await ui.findAll({ type: 'Text', text: /^(Note|Tip|Important|Warning|Caution)$/ })
  // The table has a column headed Note too; a callout's label has a colour.
  expect(labels.filter(label => label.props.color !== undefined).map(label => [label.text, label.props.color])).toEqual([
    ['Note', 'suggestion'],
    ['Tip', 'success'],
    ['Important', 'claude'],
    ['Warning', 'warning'],
    ['Caution', 'error'],
  ])
  const next = await ui.find({ type: 'Markdown', text: /second page\]\(file:.*#going-back/ })
  await ui.press({ key: next?.key ?? '', link: { href: 'file:///work/demo/second.md#going-back' } })
  expect(seen.opened).toEqual(['tour.md', 'second.md'])
  await ui.unmount()

  const second = await $.ui.mount(PANE)
  expect((await second.find({ type: 'Text', text: /^The second page$/ }))?.text).toBe('The second page')
  await second.unmount()
})

const REPLY = (text: string) =>
  ({
    plugin: 'vellum',
    component: 'AssistantMessage',
    requestId: 'reply-1',
    surface: 'terminal',
    props: { text, isFirstOfReply: true },
  }) as const

test('a markdown file named in a reply, linked or in backticks, opens in the pane', async ($, on) => {
  const seen = await engine($, on)
  const text = [
    // As a reply really wrote it: paths in backticks, which the engine would
    // otherwise draw as links to its own viewer.
    '- **Left uncommitted, not mine:** `priv/repo/seeds.exs` (changed during the session),',
    '  `docs/A.md`, `docs/GTM/cycles/` and `marketing/`. See also [the beta](docs/B.md).',
  ].join('\n')
  const ui = await $.ui.mount(REPLY(text))
  const body = await ui.find({ type: 'Markdown', text: /docs\/A\.md/ })
  expect(body?.text).toContain('[`docs/A.md`](file:///work/docs/A.md)')
  await ui.press({ key: body?.key ?? '', link: { href: 'file:///work/docs/A.md' } })
  await ui.press({ key: body?.key ?? '', link: { href: 'file:///work/docs/B.md' } })
  expect(seen.opened).toEqual(['A.md', 'B.md'])
  await ui.unmount()
})
