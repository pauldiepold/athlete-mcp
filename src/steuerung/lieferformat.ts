/**
 * Das Lieferformat des Trainingsbuchs (Spec #94): wie Einträge in jeder Lese-Ausgabe
 * aussehen — Suche, Antwort des Schreib-Tools, Anhang der Verfahren.
 *
 * Ein Markdown-Block je Eintrag: der Titel als Überschrift, darunter eine Kopfzeile in
 * **genau den Feldnamen und Formaten des Schreib-Tools**, dann der Text. Claude liest
 * so, wie es schreibt, und kann ändern, ohne umzubauen oder IDs zu raten. Daten stehen
 * in ISO (`2026-12-07`), nie deutsch. Gruppen und ihre Reihenfolge kommen aus der
 * Art-Registry.
 *
 * Ein Beispiel:
 *
 *     ### Ampel vor harter Einheit
 *     id: e57 · art: regel · status: aktiv · urheber: athlet · stand: 2026-12-07
 *     RHR ≤ 53 und HRV-Wochenschnitt ≥ 37 …
 */

import { datumInBerlin } from '../zeitzone'
import { FELDER, inGruppen, lieferGruppe } from './arten'
import type { Eintrag, Fassung, Stand, Status } from './arten'

/** Ebene der Eintrags-Überschrift; Überschriften im Text kommen darunter. */
const EINTRAG_EBENE = 3

/** Der Tag eines Zeitpunkts, wie ihn der Athlet erlebt hat. */
export function standDatum(zeitpunkt: string): string {
  return datumInBerlin(new Date(zeitpunkt))
}

/** Die Felder des Stands, die in der Kopfzeile stehen: nur gesetzte, ohne Titel und Text. */
function standFelder(stand: Stand): string[] {
  const teile: string[] = []
  for (const feld of FELDER) {
    if (feld === 'titel' || feld === 'text') continue
    const wert = stand[feld]
    if (wert === null || wert === false) continue
    teile.push(`${feld}: ${String(wert)}`)
  }
  return teile
}

/** Die Kopfzeile eines Eintrags: `id: e57 · art: regel · … · stand: 2026-12-07`. */
export function kopfzeile(e: Eintrag): string {
  return [`id: ${e.id}`, `art: ${e.art}`, ...standFelder(e.stand), `stand: ${standDatum(e.zeitpunkt)}`].join(' · ')
}

/**
 * Stuft Überschriften im Text unter die Eintrags-Überschrift herab, damit ein `# …` im
 * Text die Blöcke nicht zerlegt. Code-Blöcke bleiben unberührt.
 */
export function stufeHerab(text: string): string {
  let imCode = false
  return text
    .split('\n')
    .map((zeile) => {
      if (/^\s*(```|~~~)/.test(zeile)) imCode = !imCode
      if (imCode) return zeile
      return zeile.replace(/^(#{1,6})(?=\s|$)/, rauten => '#'.repeat(Math.min(6, rauten.length + EINTRAG_EBENE)))
    })
    .join('\n')
}

/** Überschrift und Kopfzeile, ohne Text — die Antwort des Schreib-Tools. */
export function kopf(e: Eintrag): string {
  return `${'#'.repeat(EINTRAG_EBENE)} ${e.stand.titel}\n${kopfzeile(e)}`
}

/**
 * Die Fassungen eines Eintrags, die älteste zuerst, je mit Stand, Warum und Text. Die
 * neueste ist der Eintrag darüber: Sie trägt nur Stand und Warum, denn ihr Warum sagt,
 * weshalb er zuletzt geändert wurde (Issue #110, Nachtrag).
 */
function fassungsBlock(fassungen: Fassung[]): string {
  const bloecke = fassungen.map((f, i) => {
    if (i === fassungen.length - 1) {
      return [`Fassung ${f.nr}`, `stand: ${standDatum(f.zeitpunkt)}`, ...(f.warum ? [`warum: ${f.warum}`] : []), 'der Stand oben'].join(' · ')
    }
    const zeile = [
      `Fassung ${f.nr}`,
      `stand: ${standDatum(f.zeitpunkt)}`,
      ...(f.warum ? [`warum: ${f.warum}`] : []),
      `titel: ${f.stand.titel}`,
      ...standFelder(f.stand),
    ].join(' · ')
    return f.stand.text ? `${zeile}\n${stufeHerab(f.stand.text)}` : zeile
  })
  return `Fassungen, älteste zuerst:\n\n${bloecke.join('\n\n')}`
}

/**
 * Ein Eintrag als ganzer Block: Überschrift, Kopfzeile, Text und auf Wunsch die Fassungen.
 * Die Fassungen stehen nur da, wo es mehr als eine gibt: Eine einzige ist der Eintrag
 * selbst, sie zu wiederholen verdoppelte nur die Antwort (Issue #110).
 */
export function eintragsBlock(e: Eintrag, fassungen?: Fassung[]): string {
  const teile = [kopf(e)]
  if (e.stand.text) teile[0] += `\n${stufeHerab(e.stand.text)}`
  if (fassungen && fassungen.length > 1) teile.push(fassungsBlock(fassungen))
  return teile.join('\n\n')
}

/**
 * Der Rang eines Status innerhalb einer Gruppe: was gilt, zuerst. Anders als die
 * Reihenfolge in `STATUS` (die des Lebenslaufs) steht `aktiv` vor `vorgeschlagen`.
 */
const STATUS_RANG: Record<Status, number> = { aktiv: 0, vorgeschlagen: 1, erledigt: 2, verworfen: 3 }

/**
 * Einträge gruppiert und sortiert nach der Registry, je Gruppe mit Überschrift
 * (`## Regeln`). Innerhalb der Gruppe: nach Art, dann Status (geltendes zuerst), dann
 * in der Reihenfolge des Anlegens.
 */
export function gruppiert(eintraege: Eintrag[], fassungen?: Map<string, Fassung[]>): string {
  const sortiert = [...eintraege].sort((a, b) =>
    lieferGruppe(a.art).reihenfolge - lieferGruppe(b.art).reihenfolge
    || a.art.localeCompare(b.art)
    || STATUS_RANG[a.stand.status] - STATUS_RANG[b.stand.status]
    || a.nr - b.nr,
  )
  return inGruppen(sortiert, e => e.art)
    .flatMap(({ gruppe, glieder }) => [`## ${gruppe}`, ...glieder.map(e => eintragsBlock(e, fassungen?.get(e.id)))])
    .join('\n\n')
}
