import { describe, expect, test } from 'claude-code/testing'

import {
  CALLOUTS,
  cellsOf,
  decode,
  dirOf,
  fit,
  frontmatter,
  pairsOf,
  parseTarget,
  reflow,
  resolve,
  segments,
  shown,
  slugOf,
  split,
  withLinks,
} from './markdown'
import type { Segment } from './markdown'
import { SECOND, TOUR } from './tour.fixture'

const lines = (...rows: string[]) => rows.join('\n')

describe('reflow', () => {
  test('joins a paragraph the file wraps by hand', () => {
    expect(reflow(['A line', 'the file wraps', 'by hand.'])).toEqual(['A line the file wraps by hand.'])
  })

  test('keeps a hard break, by two spaces or a backslash', () => {
    expect(reflow(['ends in two  ', 'next'])).toEqual(['ends in two  ', 'next'])
    expect(reflow(['ends in a slash\\', 'next'])).toEqual(['ends in a slash\\', 'next'])
  })

  test('leaves a fence and the lines inside it as written', () => {
    const fenced = ['text', '```sh', 'one', 'two', '```', 'after']
    expect(reflow(fenced)).toEqual(fenced)
  })

  test('does not join a list item to the paragraph above it', () => {
    expect(reflow(['text', '- item', '- next'])).toEqual(['text', '- item', '- next'])
  })

  test('joins the wrapped lines of one list item', () => {
    expect(reflow(['- one item', '  that goes on', '- two'])).toEqual(['- one item that goes on', '- two'])
  })

  test('does not join a table row to the paragraph above it', () => {
    expect(reflow(['text', '| a | b |'])).toEqual(['text', '| a | b |'])
  })

  test('joins the lines of a quote', () => {
    expect(reflow(['> one', '> two'])).toEqual(['> one two'])
  })

  test('stops at a blank line', () => {
    expect(reflow(['one', '', 'two'])).toEqual(['one', '', 'two'])
  })
})

describe('split', () => {
  test('cuts a file at its headings, levels 1 to 4', () => {
    const blocks = split(lines('# One', 'a', '## Two', 'b', '### Three', '#### Four'))
    expect(blocks.map(block => (block.kind === 'heading' ? `h${block.level}:${block.text}` : `body:${block.text}`))).toEqual([
      'h1:One',
      'body:a',
      'h2:Two',
      'body:b',
      'h3:Three',
      'h4:Four',
    ])
  })

  test('a `#` inside a fence is not a heading', () => {
    const blocks = split(lines('# Real', '', '```sh', '# a comment', '```', '', '~~~', '## also not', '~~~'))
    expect(blocks.filter(block => block.kind === 'heading').map(block => block.text)).toEqual(['Real'])
    expect(blocks[1]?.text).toContain('# a comment')
    expect(blocks[1]?.text).toContain('## also not')
  })

  test('a heading drops its markup, and its slug is the GitHub anchor', () => {
    const [heading] = split('## The `code` [link](x.md), *now*!')
    expect(heading?.text).toBe('The code link, now!')
    expect(heading?.kind === 'heading' ? heading.slug : '').toBe('the-code-link-now')
  })

  test('skips the frontmatter', () => {
    expect(split(lines('---', 'title: x', '---', '# Body')).map(block => block.text)).toEqual(['Body'])
  })
})

describe('frontmatter', () => {
  test('flat keys become rows of key and value', () => {
    const { meta, lines: rest } = frontmatter(lines('---', 'title: A tour', 'status: "draft"', 'tags: [one, two]', '---', '# Body'))
    expect(meta).toBe('title: A tour\nstatus: "draft"\ntags: [one, two]')
    expect(rest).toEqual(['# Body'])
    expect(pairsOf(meta)).toEqual([
      ['title', 'A tour'],
      ['status', 'draft'],
      ['tags', 'one, two'],
    ])
  })

  test('a block list joins into one value', () => {
    expect(pairsOf(lines('tags:', '  - one', '  - two'))).toEqual([['tags', 'one, two']])
  })

  test('nested keys and block scalars are left as YAML', () => {
    expect(pairsOf(lines('owner:', '  name: someone'))).toBeNull()
    expect(pairsOf(lines('note: |', '  a long note'))).toBeNull()
  })

  test('a file with no frontmatter keeps every line', () => {
    expect(frontmatter('# Title\n\ntext')).toEqual({ meta: '', lines: ['# Title', '', 'text'] })
  })

  test('an opening `---` that never closes is not frontmatter', () => {
    expect(frontmatter('---\ntitle: x').meta).toBe('')
  })

  test('Windows line ends are read the same', () => {
    expect(frontmatter('---\r\na: 1\r\n---\r\nbody')).toEqual({ meta: 'a: 1', lines: ['body'] })
  })
})

describe('segments', () => {
  const kinds = (text: string) => segments(text).map(segment => segment.kind)

  test('a paragraph is joined, and a code fence keeps its language and lines', () => {
    const found = segments(lines('Some text', 'wrapped.', '', '```ts', 'const a = 1', 'const b = 2', '```'))
    expect(found).toEqual([
      { kind: 'text', text: 'Some text wrapped.' },
      { kind: 'code', language: 'ts', source: 'const a = 1\nconst b = 2' },
    ])
  })

  test('a table is cut from the text around it', () => {
    expect(kinds(lines('Before', '| A | B |', '|---|---|', '| 1 | 2 |', '', 'After'))).toEqual(['text', 'table', 'text'])
  })

  test('a row with fewer cells than the head keeps the cells it has', () => {
    const [table] = segments(lines('| A | B | C |', '| --- | :-: | --: |', '| 1 | 2 |', '| x | y | z |'))
    expect(table).toEqual({
      kind: 'table',
      head: ['A', 'B', 'C'],
      align: ['left', 'center', 'right'],
      rows: [['1', '2'], ['x', 'y', 'z']],
    })
  })

  test('a pipe inside a fence is not a table', () => {
    expect(kinds(lines('```', 'a | b', '--|--', '```'))).toEqual(['code'])
  })

  test('nested list items get a level and a bullet per level', () => {
    const [list] = segments(lines('- one', '  - two', '    - three', '- four'))
    expect(list?.kind).toBe('list')
    if (list?.kind !== 'list') return
    expect(list.items.map(item => [item.level, item.marker, item.text])).toEqual([
      [0, '•', 'one'],
      [1, '◦', 'two'],
      [2, '▪', 'three'],
      [0, '•', 'four'],
    ])
    expect(list.isLoose).toBe(false)
  })

  test('a task list marks done and open items', () => {
    const [list] = segments(lines('- [ ] open', '- [x] done', '- [X] also done'))
    if (list?.kind !== 'list') throw new Error(`not a list: ${list?.kind}`)
    expect(list.items.map(item => [item.marker, item.isDone, item.text])).toEqual([
      ['☐', false, 'open'],
      ['☑', true, 'done'],
      ['☑', true, 'also done'],
    ])
  })

  test('an ordered list keeps its numbers', () => {
    const [list] = segments(lines('1. one', '2. two'))
    if (list?.kind !== 'list') throw new Error(`not a list: ${list?.kind}`)
    expect(list.items.map(item => item.marker)).toEqual(['1.', '2.'])
  })

  test('blank lines between items make a loose list', () => {
    const [list] = segments(lines('- one', '', '- two'))
    if (list?.kind !== 'list') throw new Error(`not a list: ${list?.kind}`)
    expect(list.isLoose).toBe(true)
    expect(list.items.length).toBe(2)
  })

  test('a list item with a second paragraph is left to the markdown run', () => {
    expect(kinds(lines('- one', '', '  more about one', '- two'))).toEqual(['text'])
  })

  test('each of the five callouts gets its label and a colour', () => {
    for (const label of ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']) {
      const [quote] = segments(lines(`> [!${label}]`, '> Mind the gap', '> between lines.'))
      expect(quote).toEqual({ kind: 'quote', label, text: 'Mind the gap between lines.' })
      expect(CALLOUTS[label.toLowerCase()]).toBeDefined()
    }
  })

  test('a plain quote has no label, and an unknown callout is a plain quote', () => {
    expect(segments('> just a quote')).toEqual([{ kind: 'quote', label: '', text: 'just a quote' }])
    expect(segments('> [!FOO] odd')).toEqual([{ kind: 'quote', label: '', text: '[!FOO] odd' }])
  })

  test('a rule after a blank line is a rule', () => {
    expect(kinds(lines('one', '', '---', '', 'two'))).toEqual(['text', 'rule', 'text'])
    expect(kinds(lines('one', '', '* * *', '', 'two'))).toEqual(['text', 'rule', 'text'])
  })
})

describe('cellsOf and fit', () => {
  test('cells split on pipes, an escaped pipe stays in its cell', () => {
    expect(cellsOf('| a \\| b | c |')).toEqual(['a | b', 'c'])
    expect(cellsOf('a | b')).toEqual(['a', 'b'])
  })

  test('pipes inside matching code spans stay in the cell, including spans with a literal backtick', () => {
    expect(cellsOf('| `a|b` | ``x`|y`` | c |')).toEqual(['`a|b`', '``x`|y``', 'c'])
    expect(cellsOf('a | `b|c` | d\\|')).toEqual(['a', '`b|c`', 'd|'])
  })

  test('unmatched or escaped backticks do not hide separators', () => {
    expect(cellsOf('| `a | b |')).toEqual(['`a', 'b'])
    expect(cellsOf('| \\`a | b\\` |')).toEqual(['\\`a', 'b\\`'])
  })

  test('the widest column gives way first', () => {
    expect(fit([10, 40, 5], 30)).toEqual([10, 15, 5])
    expect(fit([10, 20], 50)).toEqual([10, 20])
    expect(fit([3, 8, 10_000], 15)).toEqual([3, 6, 6])
  })

  test('a table that would need to shrink a column below six cells switches to records', () => {
    expect(fit([20, 20], 12)).toEqual([6, 6])
    expect(fit([20, 20], 11)).toBeUndefined()
    expect(fit([3, 3, 3], 8)).toBeUndefined()
  })
})

describe('withLinks', () => {
  const base = '/work/docs'
  const self = '/work/docs/A.md'

  test('a relative link becomes a file address the pane can press', () => {
    const { text, pressableLinks } = withLinks('See [b](B.md).', base, self)
    expect(text).toBe('See [b](file:///work/docs/B.md).')
    expect(pressableLinks).toContain('file:///work/docs/B.md')
  })

  test('`../` climbs out of the file folder', () => {
    expect(withLinks('[up](../README.md)', base, self).text).toBe('[up](file:///work/README.md)')
  })

  test('a fragment alone points into this file', () => {
    expect(withLinks('[s](#storage)', base, self).text).toBe('[s](file:///work/docs/A.md#storage)')
  })

  test('a fragment after a path is kept', () => {
    expect(withLinks('[s](B.md#second-part)', base, self).text).toBe('[s](file:///work/docs/B.md#second-part)')
  })

  test('an absolute path is used as it is', () => {
    expect(withLinks('[n](/etc/notes.md)', base, self).text).toBe('[n](file:///etc/notes.md)')
  })

  test('a link title is kept', () => {
    expect(withLinks('[b](B.md "Bee")', base, self).text).toBe('[b](file:///work/docs/B.md "Bee")')
  })

  test('an https link is left alone, even to a markdown file', () => {
    const source = '[web](https://example.com/guide.md) and [site](https://example.com)'
    const { text, pressableLinks } = withLinks(source, base, self)
    expect(text).toBe(source)
    expect(pressableLinks).not.toContain('https://example.com/guide.md')
    expect(pressableLinks.some(link => link.startsWith('https:'))).toBe(false)
  })

  test('a link to a file that is not markdown is left alone', () => {
    expect(withLinks('[img](pic.png)', base, self).text).toBe('[img](pic.png)')
  })

  test('a bare path to a markdown file becomes a link', () => {
    const { text, pressableLinks } = withLinks('Read notes/plan.md first.', base, self)
    expect(text).toBe('Read [notes/plan.md](file:///work/docs/notes/plan.md) first.')
    expect(pressableLinks).toEqual(['file:///work/docs/notes/plan.md'])
  })

  test('a markdown path in a code span becomes a link, and keeps its code style', () => {
    expect(withLinks('Left: `notes/plan.md`, `lib/a.ex`.', base, self).text).toBe(
      'Left: [`notes/plan.md`](file:///work/docs/notes/plan.md), `lib/a.ex`.',
    )
  })

  test('a code span that is more than a path is left alone', () => {
    const source = 'Type `/vellum docs/FILE.md` or see `priv/skills/<name>/SKILL.md`.'
    expect(withLinks(source, base, self).text).toBe(source)
  })

  test('a path with a fragment keeps it', () => {
    expect(withLinks('See `B.md#second-part`.', base, self).text).toBe(
      'See [`B.md#second-part`](file:///work/docs/B.md#second-part).',
    )
  })

  test('a link, and a path inside its text, are linked once', () => {
    expect(withLinks('[docs/B.md](B.md) and [`B.md`](B.md)', base, self).text).toBe(
      '[docs/B.md](file:///work/docs/B.md) and [`B.md`](file:///work/docs/B.md)',
    )
  })

  test('a URL that ends in a markdown file is left alone', () => {
    const source = 'From https://example.com/guide.md and <https://example.com/b.md>.'
    expect(withLinks(source, base, self).text).toBe(source)
  })

  test('a fenced block is left alone', () => {
    const source = ['```sh', 'cat notes/plan.md', '```', 'Then notes/plan.md.'].join('\n')
    expect(withLinks(source, base, self).text).toBe(
      ['```sh', 'cat notes/plan.md', '```', 'Then [notes/plan.md](file:///work/docs/notes/plan.md).'].join('\n'),
    )
  })

  test('a space written as %20 is read and written back the same', () => {
    expect(withLinks('[x](my%20file.md)', base, self).text).toBe('[x](file:///work/docs/my%20file.md)')
  })
})

describe('paths', () => {
  test('resolve', () => {
    expect(resolve('/a/b', 'c.md')).toBe('/a/b/c.md')
    expect(resolve('/a/b', '../c.md')).toBe('/a/c.md')
    expect(resolve('/a/b', './c/../d.md')).toBe('/a/b/d.md')
    expect(resolve('/a/b', '/x/y.md')).toBe('/x/y.md')
    expect(resolve('/a', '../../../c.md')).toBe('/c.md')
  })

  test('dirOf', () => {
    expect(dirOf('/a/b.md')).toBe('/a')
    expect(dirOf('/b.md')).toBe('/')
  })

  test('shown is relative only inside the working folder', () => {
    expect(shown('/work/docs/a.md', '/work')).toBe('docs/a.md')
    expect(shown('/workshop/a.md', '/work')).toBe('/workshop/a.md')
    expect(shown('/other/a.md', '/work')).toBe('/other/a.md')
  })

  test('parseTarget splits path and fragment and decodes both', () => {
    expect(parseTarget('file:///a/b%20c.md#Sec%20One')).toEqual({ path: '/a/b c.md', fragment: 'Sec One' })
    expect(parseTarget('#only')).toEqual({ path: '', fragment: 'only' })
    expect(parseTarget('docs/x.md')).toEqual({ path: 'docs/x.md', fragment: '' })
  })

  test('decode leaves a broken escape as written', () => {
    expect(decode('100%')).toBe('100%')
  })

  test('slugOf follows the GitHub anchor rule', () => {
    expect(slugOf('Hello, World!')).toBe('hello-world')
    expect(slugOf('Café au lait')).toBe('café-au-lait')
    expect(slugOf('snake_case and-dash')).toBe('snake_case-and-dash')
  })
})

describe('demo/tour.md', () => {
  const bodies = split(TOUR).flatMap(block => (block.kind === 'body' ? segments(block.text) : []))
  const of = <K extends Segment['kind']>(kind: K) =>
    bodies.filter((segment): segment is Extract<Segment, { kind: K }> => segment.kind === kind)

  test('has flat frontmatter, drawn as rows', () => {
    const rows = pairsOf(frontmatter(TOUR).meta)
    expect(rows?.map(([name]) => name)).toEqual(['title', 'kind', 'tags', 'reading'])
  })

  test('has headings at levels 1 to 4, none from inside its fence', () => {
    const headings = split(TOUR).filter(block => block.kind === 'heading')
    expect(headings.map(block => (block.kind === 'heading' ? block.level : 0))).toEqual([1, 2, 3, 4, 2, 2])
    expect(headings.map(block => block.text)).not.toContain('A heading in a fence is code, not a heading')
  })

  test('opens with one wrapped paragraph of bold, italic, code and a link', () => {
    const first = of('text')[0]?.text ?? ''
    expect(first.split('\n').length).toBe(1)
    for (const mark of ['**bold**', '*italic*', '`inline code`', '[the second page](second.md)']) {
      expect(first).toContain(mark)
    }
  })

  test('has a table with a cell too wide for its column', () => {
    const [table] = of('table')
    if (table === undefined) throw new Error('no table')
    const count = table.head.length
    const natural = Array.from({ length: count }, (_, column) =>
      Math.max(3, ...[table.head, ...table.rows].map(row => (row[column] ?? '').length)),
    )
    const widths = fit(natural, 88 - 2 * (count - 1))
    if (widths === undefined) throw new Error('expected the demo table to fit')
    expect(natural.some((width, column) => width > (widths[column] ?? 0))).toBe(true)
  })

  test('has a code block with a language', () => {
    expect(of('code').map(code => code.language)).toEqual(['markdown'])
  })

  test('has a nested list and a task list', () => {
    const [nested, tasks] = of('list')
    expect(nested?.items.map(item => item.level)).toEqual([0, 1, 1, 2, 0, 0])
    expect(tasks?.items.map(item => item.isDone)).toEqual([true, true, false, false])
  })

  test('has a plain quote and each of the five callouts', () => {
    expect(of('quote').map(quote => quote.label)).toEqual(['', 'NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'])
  })

  test('has a rule', () => {
    expect(of('rule').length).toBe(1)
  })

  test('links to a section of the second page, and that section exists', () => {
    const { text } = withLinks(TOUR, '/work/demo', '/work/demo/tour.md')
    expect(text).toContain('](file:///work/demo/second.md#going-back)')
    const slugs = split(SECOND).flatMap(block => (block.kind === 'heading' ? [block.slug] : []))
    expect(slugs).toContain('going-back')
  })
})
