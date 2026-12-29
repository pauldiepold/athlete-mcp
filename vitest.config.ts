import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vitest/config'

/**
 * `.md`-Importe als Rohtext — dasselbe, was Nitros eingebauter `raw`-Plugin im Build
 * tut (ADR-0008: die Verfahrenstexte liegen als Markdown und werden hereingezogen).
 * Vite kennt nur `?raw`; damit Test und Build **denselben** Importpfad sehen, wird die
 * endungsbasierte Auflösung hier nachgebaut statt der Query im Quelltext.
 */
function markdownAlsRohtext(): Plugin {
  return {
    name: 'markdown-als-rohtext',
    enforce: 'pre',
    async transform(_code, id) {
      if (!id.endsWith('.md')) return
      const inhalt = await readFile(id, 'utf8')
      return { code: `export default ${JSON.stringify(inhalt)}`, map: null }
    },
  }
}

export default defineConfig({
  plugins: [markdownAlsRohtext()],
  resolve: {
    alias: {
      '~~': resolve(import.meta.dirname),
      '#shared': resolve(import.meta.dirname, 'shared'),
    },
  },
  test: {
    include: ['test/unit/**/*.test.ts'],
  },
})
