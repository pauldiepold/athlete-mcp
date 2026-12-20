import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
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

// Eigener Test-Runner fürs Web-Target (das Root-vitest deckt nur src/ + test/ ab).
// Bewusst minimal: hier werden die puren, Nuxt-unabhängigen Server-Module getestet
// (der Operator-Guard aus Issue #14, die MCP-Tool-Registrierung aus ADR-0007).
export default defineConfig({
  plugins: [markdownAlsRohtext()],

  test: {
    // Dazu `shared/` — die puren Module, die sich Server und Browser teilen; zuerst
    // die Zustandslogik der Startseite (Issue #51), deren Fall-Reihenfolge die
    // eigentliche Entscheidung ist und in keinem Vue-Template prüfbar wäre.
    // Und `app/utils/` — die Nuxt-freien Hilfen der Oberfläche. Vue-Komponenten bleiben
    // draußen (sie bräuchten eine Nuxt-Umgebung); was sich als pure Funktion
    // herausziehen lässt, wird hier geprüft statt im Template.
    include: ['server/**/*.test.ts', 'shared/**/*.test.ts', 'app/utils/**/*.test.ts'],
  },

  // Derselbe @shared-Alias wie in nuxt.config.ts: die Domänen-Bibliothek unter ../src
  // wird direkt importiert, nicht dupliziert (ADR-0004).
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('../src', import.meta.url)),
      // Nuxts `shared/`-Verzeichnis, das `server/utils/steuerung.ts` über `#shared` anspricht.
      '#shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
})
