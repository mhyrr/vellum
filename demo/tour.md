---
title: A tour of Vellum
kind: demo
tags: [markdown, terminal, reading]
reading: about three minutes
---

# A tour of Vellum

This page is a sample. It uses each kind of block that Vellum draws, so
you can see them all in one place. The lines of this paragraph are
wrapped by hand in the file, at about seventy columns. Vellum joins
them and wraps them again at the width of the pane. It keeps **bold**,
*italic* and `inline code` as they are, and a link to
[the second page](second.md) opens in the pane, not in a browser.

## Moving around

Press `c` to see the contents of this page, then pick a heading to go to
it. Press `b` to come back after you follow a link. Press `m` to hide
the rows at the top of the page, which come from the file's
frontmatter.

### The keys

| Key | Does | Note |
| --- | --- | --- |
| `c` | Shows the contents list | Each heading is one row. Pick a row to go to that heading, and the list closes. |
| `f` | Gives the pane the full window | Press it again to put the pane back beside the chat. |
| `b` | Goes back | Only shows after you follow a link. |
| `r` | Reloads the file | Use it when the file changes on disk. |

#### A note on width

A docked pane takes at most part of the terminal. Prose stops at 88
columns, so a long line never runs the full width of a wide window.

## Blocks

A code block sits in a tinted panel, with its language named at the top
right:

```markdown
# A heading in a fence is code, not a heading

> [!TIP]
> Five callouts: NOTE, TIP, IMPORTANT, WARNING and CAUTION.
```

A list keeps a hanging indent, and each level gets its own bullet:

- Headings
  - A title in the accent colour
  - A thin rule above each section
    - and a plain bold line below that
- Tables, with columns sized to fit
- Code, lists, quotes and callouts

A task list shows what is done:

- [x] Open a file with `/vellum demo/tour.md`
- [x] Read the blocks on this page
- [ ] Follow the link to the second page
- [ ] Press `b` to come back

> A quote gets a quiet bar at its left, and its text is dimmed a little,
> so it reads as an aside.

> [!NOTE]
> A note is for something useful that the reader can skip.

> [!TIP]
> Click the name of a markdown file in one of Claude's replies to open it
> here.

> [!IMPORTANT]
> Vellum only reads files. It never writes to them.

> [!WARNING]
> Clicks need the fullscreen terminal layout.

> [!CAUTION]
> The code panel's tint is chosen for a dark theme.

---

## Where next

The [second page](second.md#going-back) shows how a link can point to one
section of a file. When you get there, press `b` to come back here.
