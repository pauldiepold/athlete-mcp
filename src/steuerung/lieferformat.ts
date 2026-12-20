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

import { zahl } from '../zahl'
import { datumInBerlin } from '../zeitzone'
import { FELDER, inGruppen, lieferGruppe } from './arten'
import type { Eintrag, Fassung, Stand, Status } from './arten'
import type { Lage } from './lage'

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

/**
 * Was die Kopfzeile außer den Feldern tragen kann: die Lage eines Blocks (Issue #112) oder Termins.
 * Wie `stand` ist sie abgeleitet und kein Feld des Schreib-Tools.
 */
export interface Kopfzusatz {
  lage?: Lage | null
}

/** Die Kopfzeile eines Eintrags: `id: e57 · art: regel · … · stand: 2026-12-07`. */
export function kopfzeile(e: Eintrag, { lage }: Kopfzusatz = {}): string {
  return [
    `id: ${e.id}`, `art: ${e.art}`, ...standFelder(e.stand), `stand: ${standDatum(e.zeitpunkt)}`,
    ...(lage ? [`lage: ${lage}`] : []),
  ].join(' · ')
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
export function kopf(e: Eintrag, zusatz: Kopfzusatz = {}): string {
  return `${'#'.repeat(EINTRAG_EBENE)} ${e.stand.titel}\n${kopfzeile(e, zusatz)}`
}

/**
 * Die Fassungen eines Eintrags, die älteste zuerst, je mit Stand, Warum und Text. Die
 * neueste ist der Eintrag darüber: Sie trägt nur Stand und Warum, denn ihr Warum sagt,
 * weshalb er zuletzt geändert wurde (Issue #110, Nachtrag).
 */
function fassungsBlock(fassungen: Fassung[]): string {
  const bloecke = fassungen.map((f, i) => {
    const anfang = [`Fassung ${f.nr}`, `stand: ${standDatum(f.zeitpunkt)}`, ...(f.warum ? [`warum: ${f.warum}`] : [])]
    if (i === fassungen.length - 1) return [...anfang, 'der Stand oben'].join(' · ')
    const zeile = [...anfang, `titel: ${f.stand.titel}`, ...standFelder(f.stand)].join(' · ')
    return f.stand.text ? `${zeile}\n${stufeHerab(f.stand.text)}` : zeile
  })
  return `Fassungen, älteste zuerst:\n\n${bloecke.join('\n\n')}`
}

/**
 * Ein Eintrag als ganzer Block: Überschrift, Kopfzeile, Text und auf Wunsch die Fassungen.
 * Die Fassungen stehen nur da, wo es mehr als eine gibt: Eine einzige ist der Eintrag
 * selbst, sie zu wiederholen verdoppelte nur die Antwort (Issue #110).
 */
export function eintragsBlock(e: Eintrag, fassungen?: Fassung[], zusatz: Kopfzusatz = {}): string {
  const teile = [kopf(e, zusatz)]
  if (e.stand.text) teile[0] += `\n${stufeHerab(e.stand.text)}`
  if (fassungen && fassungen.length > 1) teile.push(fassungsBlock(fassungen))
  return teile.join('\n\n')
}

/** So lang ist der Anfang des Texts in einer kompakten Zeile höchstens. */
const KOMPAKT_HOECHSTENS_ZEICHEN = 160

/**
 * Die erste Zeile des Texts mit Inhalt, ohne Markdown-Zeichen am Anfang und auf
 * `KOMPAKT_HOECHSTENS_ZEICHEN` gekürzt; leer, wenn es keinen Text gibt.
 */
function ersteZeile(text: string | null): string {
  const zeile = (text ?? '').split('\n').map(z => z.replace(/^\s*(?:#+|[-*+]|\d+\.)\s+/, '').trim()).find(z => z !== '') ?? ''
  return zeile.length > KOMPAKT_HOECHSTENS_ZEICHEN ? `${zeile.slice(0, KOMPAKT_HOECHSTENS_ZEICHEN - 1).trimEnd()}…` : zeile
}

/** Das Datum eines Eintrags, bei einem mehrtägigen Termin `datum–bis`; `null` ohne Datum. */
export function zeitraumText({ datum, bis }: Pick<Stand, 'datum' | 'bis'>): string | null {
  if (!datum) return null
  return bis && bis !== datum ? `${datum}–${bis}` : datum
}

/**
 * Ein Eintrag als eine Zeile (Issue #112): Titel, ID, die Felder, die ohne Text etwas
 * sagen (Datum, bei einem Termin bis zum letzten Tag, Wochen eines Blocks und die Lage, Distanz, Zielzeit, Ergebnis), ein
 * Status außer `aktiv` und der Anfang des Texts. Ein Rennen ist so ohne den Text
 * aussagekräftig: `- Halbmarathon Berlin (e5) · 2027-04-04 · 21,1 km · Ziel 1:24:00 — …`.
 * Mit `mitArt` steht die Art neben der ID, für Listen aus mehreren Arten.
 */
export function kompakteZeile(e: Eintrag, { lage, mitArt = false }: Kopfzusatz & { mitArt?: boolean } = {}): string {
  const s = e.stand
  const teile = [`- ${s.titel} (${e.id}${mitArt ? `, ${e.art}` : ''})`]
  if (s.datum) teile.push(zeitraumText(s)!)
  if (s.von_kw && s.bis_kw) teile.push(`${s.von_kw}–${s.bis_kw}`)
  if (lage) teile.push(lage)
  if (s.distanz_km !== null) teile.push(`${zahl(s.distanz_km)} km`)
  if (s.zielzeit) teile.push(`Ziel ${s.zielzeit}`)
  if (s.ergebnis) teile.push(`Ergebnis ${s.ergebnis}`)
  if (s.status !== 'aktiv') teile.push(s.status)
  const anfang = ersteZeile(s.text)
  return teile.join(' · ') + (anfang ? ` — ${anfang}` : '')
}

/**
 * Glieder einer Gruppe untereinander: Kompakte Zeilen (`- …`) bilden eine Liste ohne
 * Leerzeile, ganze Einträge bleiben durch eine Leerzeile getrennt.
 */
export function untereinander(teile: string[]): string {
  return teile.reduce((text, teil, i) => {
    if (i === 0) return teil
    const liste = teil.startsWith('- ') && /(^|\n)- [^\n]*$/.test(text)
    return `${text}${liste ? '\n' : '\n\n'}${teil}`
  }, '')
}

/** Sortiert nach der Registry: Gruppe, Art, Status (geltendes zuerst), Anlegen. */
export function sortiert(eintraege: Eintrag[]): Eintrag[] {
  return [...eintraege].sort((a, b) =>
    lieferGruppe(a.art).reihenfolge - lieferGruppe(b.art).reihenfolge
    || a.art.localeCompare(b.art)
    || STATUS_RANG[a.stand.status] - STATUS_RANG[b.stand.status]
    || a.nr - b.nr,
  )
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
  return inGruppen(sortiert(eintraege), e => e.art)
    .flatMap(({ gruppe, glieder }) => [`## ${gruppe}`, ...glieder.map(e => eintragsBlock(e, fassungen?.get(e.id)))])
    .join('\n\n')
}
