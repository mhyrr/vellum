# Vellum

A reading pane for markdown in Claude Code.

| Built-in viewer | Vellum |
| --- | --- |
| <img src="assets/before.png" alt="demo/tour.md in Claude Code's built-in viewer: numbered lines of raw markdown, with pipes for the table and asterisks around bold text" width="420"> | <img src="assets/pane.png" alt="demo/tour.md in the Vellum pane: frontmatter as rows, a coloured title, a wrapped paragraph with bold, italic and a link, and a table with aligned columns" width="420"> |

Claude Code's built-in file viewer shows a markdown file as numbered lines of
raw text. Vellum is a mod that opens the file as a typeset page beside the
chat: headings look like headings, tables line up, code sits in a panel, and
the text wraps at a width you can read.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install vellum --marketplace mhyrr/vellum
```

Answer `y` to add the marketplace, then pick a scope. Or from a shell:

```
claude plugin install vellum --marketplace mhyrr/vellum
```

In the desktop app, where `/plugin` does not run: click + next to the prompt
box, then Plugins, Add marketplace with `mhyrr/vellum`, then Add plugin.

## Try it

The repository holds a sample page, [demo/tour.md](demo/tour.md), that uses
every block Vellum draws. Get a copy and open it:

```
git clone https://github.com/mhyrr/vellum
cd vellum
claude
```

Then type `/vellum demo/tour.md`. To try a click, ask Claude which file to read
first, and click `demo/tour.md` in the reply.

## Use

- Click the name of a markdown file in one of Claude's replies. This needs the
  fullscreen terminal layout, which is the layout that reports clicks.
- Or type `/vellum docs/FILE.md`. With no path, `/vellum` reopens the last file,
  or `README.md`.

The pane sits beside the chat, and the chat stays live while you read:

![The Vellum pane docked to the right of a Claude Code session, beside a reply that links to demo/tour.md](assets/beside-chat.png)

Keys, while the pane has the keyboard:

| Key | Does |
| --- | --- |
| `c` | Show the contents list; pick a heading to jump to it |
| `f` | Give the pane the full window, or put it back beside the chat |
| `m` | Hide or show the frontmatter |
| `b` | Go back to the file you came from |
| `t` | Go to the top |
| `r` | Reload the file from disk |
| Esc | Close the pane |

<img src="assets/contents.png" alt="The contents list of demo/tour.md: its headings, indented by level" width="560">

## What it draws

<img src="assets/blocks.png" alt="A table with wrapped cells, a code panel labelled markdown, and a nested list, in the Vellum pane" width="560">

- **Headings**: a title in the accent colour, and a thin rule above each section.
- **Paragraphs**: lines the file wraps by hand are joined and wrapped once, at
  the pane's width, up to 88 columns.
- **Tables** have a bold header row and wrapping cells. Columns follow the
  alignment markers in the rule line. When they cannot fit in the pane,
  each row appears as a record with labelled values.
- **Code**: a tinted panel with syntax highlighting and the language's name.
- **Lists**: hanging indents, a bullet per nesting level, task checkboxes.
- **Quotes and callouts**: a coloured bar; `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`,
  `[!WARNING]` and `[!CAUTION]` get a label and a colour of their own.
- **Frontmatter**: YAML at the top of a file is shown as rows of key and value,
  or as a YAML block when it nests.
- **Links**: a link to another markdown file opens in the pane, `#section`
  anchors included.

## What it changes in a session

Vellum is a hooks module, and it does three things you should know about:

1. It adds one short section to the system prompt. The section asks Claude to
   write the name of a markdown file as a link, so that there is something to
   click. The text is the `LINKS` constant in `hooks/register.tsx`.
2. It redraws a reply that names a markdown file, to catch the click. Every
   other reply is left alone.
3. It reads the files you open, with the same access the session has. It
   writes nothing and sends nothing anywhere.

## Limits

- The terminal has one typeface and one size, so hierarchy comes from weight,
  colour, rules and space.
- A docked pane is at most 45% of the terminal's width; that limit is Claude
  Code's. Press `f` for the full window.
- A list item that holds a second paragraph or a code block is drawn the plain
  way, as a reply draws it.
- Images, raw HTML and reference-style links are not handled yet.
- The code panel's tint is chosen for a dark theme.

## Report a problem

Open an issue at [github.com/mhyrr/vellum/issues](https://github.com/mhyrr/vellum/issues)
with a screenshot, the terminal app you use, and your Claude Code theme.

## Develop

```
claude --plugin-dir .          # run a session with the mod loaded from this folder
claude plugin validate .       # check the manifest and the module
claude plugin test .           # run the tests in hooks/
sh demo/fixture.sh             # after editing demo/*.md: copy the pages into the tests' fixture
```

## License

MIT
