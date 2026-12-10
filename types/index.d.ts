export type Doc = {
  /** Absolute path of the file shown. */
  path: string
  /** The file's text as read. */
  text: string
  /** Absolute paths of the files read before this one, oldest first. */
  trail: string[]
  isContentsOpen: boolean
  /** True once the reader hid the frontmatter; it stays hidden across files. */
  isMetaHidden?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    vellum: { doc: Shaped<Doc | null> }
  }
}
