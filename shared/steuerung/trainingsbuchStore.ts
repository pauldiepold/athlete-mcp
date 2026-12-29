/**
 * Tiefes Modul: die Einträge und Fassungen des Trainingsbuchs in D1 (ADR-0010).
 *
 * Versteckt das Schema (`migrations/0004_trainingsbuch.sql`): Jede Abfrage ist an den
 * Athleten gebunden, eine fremde ID findet deshalb nichts. Geschrieben wird nur über
 * `speichere`, atomar in einem `batch` — ein fehlerhafter Aufruf speichert nichts, und
 * ein Aufruf mit mehreren Einträgen speichert alle oder keinen.
 *
 * Kennt keine Prüfregeln: Was gespeichert werden darf, entscheidet vorher die
 * Art-Registry (`arten.ts`).
 */

import type { Art, Eintrag, Fassung, Stand, Status, Urheber } from './arten'

/** Eine Zeile aus `steuerung_fassung`, wie D1 sie liefert. */
interface FassungsZeile {
  eintrag_id: string
  nr: number
  zeitpunkt: string
  warum: string | null
  titel: string
  text: string | null
  status: string
  urheber: string
  woche: string | null
  datum: string | null
  bis: string | null
  aktivitaet_id: number | null
  block: string | null
  von_kw: string | null
  bis_kw: string | null
  zielrennen: string | null
  distanz_km: number | null
  zielzeit: string | null
  ergebnis: string | null
  aufgeraeumt: string | null
  vertreter: string | null
  schluessel: number
  sperre: number
}

function standAus(z: FassungsZeile): Stand {
  return {
    titel: z.titel,
    text: z.text,
    status: z.status as Status,
    urheber: z.urheber as Urheber,
    woche: z.woche,
    datum: z.datum,
    bis: z.bis,
    aktivitaet_id: z.aktivitaet_id,
    block: z.block,
    von_kw: z.von_kw,
    bis_kw: z.bis_kw,
    zielrennen: z.zielrennen,
    distanz_km: z.distanz_km,
    zielzeit: z.zielzeit,
    ergebnis: z.ergebnis,
    aufgeraeumt: z.aufgeraeumt,
    schluessel: z.schluessel === 1,
    sperre: z.sperre === 1,
  }
}

/** Was ein Aufruf speichert: neue Einträge und neue Fassungen bestehender. */
export interface Speicherauftrag {
  neu: { art: string, stand: Stand, warum: string | null }[]
  fassungen: { id: string, stand: Stand, warum: string }[]
}

const FASSUNG_EINFUEGEN
  = 'INSERT INTO steuerung_fassung (user_id, eintrag_id, nr, zeitpunkt, warum, titel, text, status, urheber, '
    + 'woche, datum, aktivitaet_id, block, von_kw, bis_kw, zielrennen, distanz_km, zielzeit, ergebnis, aufgeraeumt, bis, schluessel, sperre, vertreter) '
    + 'VALUES (?, ?, (SELECT COALESCE(MAX(nr), 0) + 1 FROM steuerung_fassung WHERE user_id = ? AND eintrag_id = ?), '
    + '?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'

export class TrainingsbuchStore {
  constructor(private readonly db: D1Database) {}

  /** Alle Einträge des Athleten mit ihrem gültigen Stand, in der Reihenfolge des Anlegens. */
  async eintraege(userId: string): Promise<Eintrag[]> {
    const { results } = await this.db
      .prepare(
        'SELECT e.nr AS eintrag_nr, e.art, f.* FROM steuerung_eintrag e '
        + 'JOIN steuerung_fassung f ON f.user_id = e.user_id AND f.eintrag_id = e.id '
        + 'WHERE e.user_id = ? AND f.nr = (SELECT MAX(nr) FROM steuerung_fassung '
        + 'WHERE user_id = e.user_id AND eintrag_id = e.id) '
        + 'ORDER BY e.nr',
      )
      .bind(userId)
      // Die Art ist eine aus dem Enum: Geschrieben wird nur, was die Registry geprüft hat.
      .all<FassungsZeile & { eintrag_nr: number, art: Art }>()
    return results.map(z => ({ id: z.eintrag_id, nr: z.eintrag_nr, art: z.art, stand: standAus(z), zeitpunkt: z.zeitpunkt }))
  }

  /** Ist der Umzug der Legacy-Grundlagen abgeschlossen (ADR-0014)? */
  async umzugAbgeschlossen(userId: string): Promise<boolean> {
    const zeile = await this.db.prepare('SELECT 1 AS ja FROM steuerung_umzug WHERE user_id = ?').bind(userId).first<{ ja: number }>()
    return zeile !== null
  }

  /** Wer in diesem Buch je in *Vertretung* geschrieben hat, jeder einmal. */
  async vertreter(userId: string): Promise<string[]> {
    const { results } = await this.db
      .prepare('SELECT DISTINCT vertreter FROM steuerung_fassung WHERE user_id = ? AND vertreter IS NOT NULL ORDER BY vertreter')
      .bind(userId)
      .all<{ vertreter: string }>()
    return results.map(z => z.vertreter)
  }

  /** Alle Fassungen aller Einträge des Athleten, je Eintrag die älteste zuerst. */
  async fassungen(userId: string): Promise<Map<string, Fassung[]>> {
    const { results } = await this.db
      .prepare('SELECT * FROM steuerung_fassung WHERE user_id = ? ORDER BY eintrag_id, nr')
      .bind(userId)
      .all<FassungsZeile>()
    const jeEintrag = new Map<string, Fassung[]>()
    for (const z of results) {
      const liste = jeEintrag.get(z.eintrag_id) ?? []
      liste.push({ nr: z.nr, zeitpunkt: z.zeitpunkt, warum: z.warum, stand: standAus(z), vertreter: z.vertreter ?? null })
      jeEintrag.set(z.eintrag_id, liste)
    }
    return jeEintrag
  }

  /**
   * Speichert einen Aufruf atomar und liefert die IDs der neuen Einträge in Reihenfolge.
   *
   * Die Nummern neuer Einträge werden vorher gelesen. Schreibt ein zweiter Aufruf
   * desselben Athleten dazwischen, scheitert der `batch` an der Eindeutigkeit und
   * speichert nichts — bei einem einzigen Schreiber (Claude) ein theoretischer Fall.
   */
  async speichere(
    userId: string,
    auftrag: Speicherauftrag,
    zeitpunkt: string,
    { umzugAbschliessen = false, vertreter = null }: { umzugAbschliessen?: boolean, vertreter?: string | null } = {},
  ): Promise<string[]> {
    const zeile = await this.db
      .prepare('SELECT COALESCE(MAX(nr), 0) AS nr FROM steuerung_eintrag WHERE user_id = ?')
      .bind(userId)
      .first<{ nr: number }>()
    let nr = zeile?.nr ?? 0

    const anweisungen: D1PreparedStatement[] = []
    const fassung = (id: string, stand: Stand, warum: string | null) =>
      this.db.prepare(FASSUNG_EINFUEGEN).bind(
        userId, id, userId, id, zeitpunkt, warum,
        stand.titel, stand.text, stand.status, stand.urheber, stand.woche, stand.datum, stand.aktivitaet_id,
        stand.block, stand.von_kw, stand.bis_kw, stand.zielrennen,
        stand.distanz_km, stand.zielzeit, stand.ergebnis, stand.aufgeraeumt, stand.bis, stand.schluessel ? 1 : 0, stand.sperre ? 1 : 0, vertreter,
      )

    const neueIds: string[] = []
    for (const { art, stand, warum } of auftrag.neu) {
      nr += 1
      const id = `e${nr}`
      neueIds.push(id)
      anweisungen.push(
        this.db.prepare('INSERT INTO steuerung_eintrag (user_id, id, nr, art) VALUES (?, ?, ?, ?)').bind(userId, id, nr, art),
        fassung(id, stand, warum),
      )
    }
    for (const { id, stand, warum } of auftrag.fassungen) anweisungen.push(fassung(id, stand, warum))
    // Der Abschluss des Umzugs gehört in denselben Batch: Er gilt nur, wenn auch die
    // Einträge dieses Aufrufs gespeichert sind. Ein zweiter Abschluss ändert nichts.
    if (umzugAbschliessen) {
      anweisungen.push(this.db
        .prepare('INSERT INTO steuerung_umzug (user_id, abgeschlossen) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING')
        .bind(userId, zeitpunkt))
    }

    if (anweisungen.length > 0) await this.db.batch(anweisungen)
    return neueIds
  }
}
