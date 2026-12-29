/**
 * Test-Helfer: eine D1-Hülle über die in Node eingebaute SQLite (`node:sqlite`, Spec #94).
 *
 * Sie führt **alle** Migrationen aus `server/db/migrations/sqlite/` in Reihenfolge aus und bildet den Teil
 * der D1-API ab, den die Stores benutzen: `prepare` → `bind` → `first`/`all`/`run`, dazu
 * `batch` als Transaktion. Damit testen die Tickets des Trainingsbuchs über den
 * MCP-Server gegen das echte Schema, statt SQL an Teilstrings zu erkennen.
 *
 * Liegt bewusst **nicht** unter `server/utils/`: Nuxt scannt das Verzeichnis und zöge
 * `node:sqlite` ins Worker-Bundle.
 *
 * Geladen über `createRequire`, weil Vite `node:sqlite` je nach Version nicht als
 * eingebautes Modul erkennt und den Import sonst auflösen will.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { DatabaseSync as DatabaseSyncTyp, SQLInputValue } from 'node:sqlite'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite')

const MIGRATIONEN = fileURLToPath(new URL('../../server/db/migrations/sqlite/', import.meta.url))

/** D1 lehnt `undefined` ab (D1_TYPE_ERROR); die Hülle auch, damit ein Fehler im Store auffällt. */
function pruefeWerte(werte: unknown[]): SQLInputValue[] {
  return werte.map((wert, i) => {
    if (wert === undefined) throw new Error(`D1_TYPE_ERROR: Wert ${i + 1} ist undefined`)
    if (typeof wert === 'boolean') return wert ? 1 : 0
    return wert as SQLInputValue
  })
}

class Anweisung {
  constructor(
    private readonly db: DatabaseSyncTyp,
    readonly sql: string,
    readonly werte: SQLInputValue[] = [],
  ) {}

  bind(...werte: unknown[]): Anweisung {
    return new Anweisung(this.db, this.sql, pruefeWerte(werte))
  }

  async first<T>(spalte?: string): Promise<T | null> {
    const zeile = this.db.prepare(this.sql).get(...this.werte) as Record<string, unknown> | undefined
    if (!zeile) return null
    return (spalte ? zeile[spalte] : { ...zeile }) as T
  }

  async all<T>() {
    return { results: this.alleZeilen() as T[], success: true, meta: {} }
  }

  async run() {
    return this.ausfuehren()
  }

  alleZeilen(): Record<string, unknown>[] {
    return this.db.prepare(this.sql).all(...this.werte).map(z => ({ ...z }))
  }

  ausfuehren() {
    const anweisung = this.db.prepare(this.sql)
    // `all` für Abfragen, `run` für Schreibendes — wie D1, das in `batch` beides annimmt.
    if (/^\s*(SELECT|WITH)\b/i.test(this.sql)) {
      return { results: this.alleZeilen(), success: true, meta: {} }
    }
    const { changes } = anweisung.run(...this.werte)
    return { results: [], success: true, meta: { changes: Number(changes) } }
  }
}

/** Eine frische, leere Datenbank mit allen Migrationen, verkleidet als `D1Database`. */
export function d1Sqlite(): D1Database {
  const db = new DatabaseSync(':memory:')
  // D1 setzt Fremdschlüssel durch; die Hülle tut es auch.
  db.exec('PRAGMA foreign_keys = ON')
  for (const datei of readdirSync(MIGRATIONEN).filter(d => d.endsWith('.sql')).sort()) {
    db.exec(readFileSync(MIGRATIONEN + datei, 'utf8'))
  }

  const d1 = {
    prepare: (sql: string) => new Anweisung(db, sql),
    async batch(anweisungen: Anweisung[]) {
      db.exec('BEGIN')
      try {
        const ergebnisse = anweisungen.map(a => a.ausfuehren())
        db.exec('COMMIT')
        return ergebnisse
      }
      catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    },
    async exec(sql: string) {
      db.exec(sql)
      return { count: 0, duration: 0 }
    },
  }
  return d1 as unknown as D1Database
}
