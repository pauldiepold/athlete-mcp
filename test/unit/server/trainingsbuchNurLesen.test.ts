import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Rauchtest zu Issue #92: Keine Route der Weboberfläche schreibt ins Trainingsbuch.
 * Geschrieben wird es nur von Claude über den Connector (ADR-0011): `save_training_entries`
 * im MCP-Server, nicht über eine HTTP-Route daneben. Geprüft wird über die Dateien der
 * Routes, weil Nitro sie aus genau diesen Dateien baut.
 */

const SERVER = fileURLToPath(new URL('../../../server/', import.meta.url))
const ROUTEN = ['api', 'routes'].map(d => join(SERVER, d))

function dateien(verzeichnis: string): string[] {
  return readdirSync(verzeichnis).flatMap((name) => {
    const pfad = join(verzeichnis, name)
    return statSync(pfad).isDirectory() ? dateien(pfad) : [pfad]
  })
}

const alle = ROUTEN.flatMap(dateien).filter(d => /\.(ts|js|mjs)$/.test(d) && !d.includes('.test.'))

describe('Trainingsbuch im Browser nur lesen', () => {
  it('hat unter /api/steuerung nur GET-Routen', () => {
    const steuerung = alle.filter(d => relative(SERVER, d).startsWith(join('api', 'steuerung')))

    expect(steuerung.length).toBeGreaterThan(0)
    for (const datei of steuerung) {
      expect(relative(SERVER, datei)).toMatch(/\.get\.ts$/)
    }
  })

  it('ruft in keiner Route einen Schreibweg des Trainingsbuchs auf', () => {
    // Die Schreibwege: das alte Markdown (`schreibeLegacyPlan`, `schreibeLegacyWoche` aus den Test-Fixtures), Einträge über das
    // Trainingsbuch (`schreibe`) oder direkt über den Store (`speichere`).
    const schreibwege = /\b(schreibeLegacyPlan|schreibeLegacyWoche|speichere)\s*\(|\.schreibe\s*\(/

    const treffer = alle.filter(d => schreibwege.test(readFileSync(d, 'utf8'))).map(d => relative(SERVER, d))

    expect(treffer).toEqual([])
  })
})
