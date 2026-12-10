import { expect, test } from 'claude-code/testing'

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
  '/work/docs/A.md': [
    '---',
    'status: draft',
    'tags:',
    '  - one',
    '  - two',
    '---',
    '# Alpha',
    '',
    'See [the other](B.md#second-part), a line',
    'the file wraps by hand.',
    '',
    '- one item',
    '  that goes on',
    '- two',
    '',
    '```sh',
    '# not a heading',
    '```',
    '',
    '## Details',
    '',
    'More.',
    '',
    '| What | Where |',
    '|---|---|',
    '| a feed | `feed.xml` |',
  ].join('\n'),
  '/work/docs/B.md':
    '# Beta\n\nText.\n\n## Second part\n\n> [!WARNING]\n> Mind the gap\n> between lines.\n\n- [x] done\n  - inner\n\n---\n\nEnd.',
}

test('the command opens a file, and a link in it opens the next', async ($, on) => {
  const opened: string[] = []
  on('command.register', () => ({ value: { command: 'vellum' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/work' }))
  on('ui.open', (_, e) => {
    opened.push(e.title ?? '')

    return { value: { isPlaced: true } }
  })
  on('ui.scroll', () => ({}))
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
  await $.command.run({
    command: 'vellum',
    args: 'docs/A.md',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 120 },
  })
  expect(opened).toEqual(['A.md'])

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /Alpha/ }))?.text).toBe('Alpha')
  expect((await ui.find({ type: 'Text', text: /^Details$/ }))?.text).toBe('Details')
  // Frontmatter is drawn as rows of key and value, and `m` hides it.
  expect((await ui.find({ type: 'Text', text: /^draft$/ }))?.text).toBe('draft')
  expect((await ui.find({ type: 'Text', text: /^one, two$/ }))?.text).toBe('one, two')
  // A `#` inside a fence is not a heading.
  expect(await ui.find({ type: 'Text', text: /not a heading/i })).toBeUndefined()

  const body = await ui.find({ type: 'Markdown', text: /the other/ })
  expect(body?.text).toContain('](file:///work/docs/B.md#second-part)')
  // Lines wrapped by hand are joined; a new list item still starts a line.
  expect(body?.text).toContain('a line the file wraps by hand.')
  // The pane draws the list: a marker, and each item's words beside it.
  expect((await ui.find({ type: 'Markdown', text: /one item/ }))?.text).toBe('one item that goes on')
  expect((await ui.findAll({ type: 'Text', text: /^•$/ })).length).toBe(2)
  expect(await ui.find({ type: 'Code' })).toBeDefined()
  // A table is drawn by the pane: a bold head and a cell for each value.
  expect((await ui.find({ type: 'Text', text: /^Where$/ }))?.text).toBe('Where')
  expect((await ui.find({ type: 'Markdown', text: /feed\.xml/ }))?.text).toBe('`feed.xml`')
  await ui.press({ key: 'meta' })
  await ui.press({ key: 'b1-0', link: { href: 'file:///work/docs/B.md#second-part' } })
  expect(opened).toEqual(['A.md', 'B.md'])
  await ui.unmount()

  const next = await $.ui.mount(PANE)
  expect((await next.find({ type: 'Text', text: /Beta/ }))?.text).toBe('Beta')
  expect((await next.find({ type: 'Text', text: /^Warning$/ }))?.text).toBe('Warning')
  expect((await next.find({ type: 'Markdown', text: /Mind/ }))?.text).toBe('Mind the gap between lines.')
  expect(await next.find({ type: 'Text', text: /^☑$/ })).toBeDefined()
  expect(await next.find({ type: 'Text', text: /^◦$/ })).toBeDefined()
  expect(await next.find({ type: 'Text', text: /· · ·/ })).toBeDefined()
  // The file left behind is one press away.
  await next.press({ key: 'back' })
  await next.unmount()
  const back = await $.ui.mount(PANE)
  expect(await back.find({ type: 'Text', text: /^draft$/ })).toBeUndefined()
  expect(await back.find({ type: 'Button', text: /show meta/ })).toBeDefined()
  await back.unmount()
})
