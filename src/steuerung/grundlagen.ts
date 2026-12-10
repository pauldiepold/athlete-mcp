/**
 * Die Grundlagen zur Anzeige im Browser (Issue #92): alle Einträge ohne Woche, nach den
 * Gruppen der Art-Registry, je mit ihren Fassungen, dazu die alten Grundlagen. Das Web
 * zeigt nur an (ADR-0011), deshalb liefert dieses Modul Struktur statt Markdown im
 * Lieferformat — dessen Kopfzeilen sind für Claude, nicht für den Athleten.
 *
 * Die Wochen setzt `woche.ts` zusammen, für Claude und für das Web dasselbe Modul.
 */

import { lieferGruppe, traegtWochenstatus } from './arten'
import type { Eintrag, Fassung } from './arten'
import { SteuerungStore } from './steuerungStore'
import { Trainingsbuch } from './trainingsbuch'
import { TrainingsbuchStore } from './trainingsbuchStore'
import type { WochenEintrag } from './woche'

/** Eine Gruppe der Grundlagen, z. B. „Regeln“, mit ihren Einträgen. */
export interface GrundlagenGruppe {
  gruppe: string
  /** Was gilt (aktiv, vorgeschlagen), zuerst. */
  geltend: WochenEintrag[]
  /** Was nicht mehr gilt (erledigt, verworfen). */
  frueher: WochenEintrag[]
}

export interface Grundlagen {
  gruppen: GrundlagenGruppe[]
  /** Die Grundlagen im alten Format, `null`, wenn es keine gibt. */
  legacy: string | null
  /** Läuft der Umzug der alten Grundlagen noch (ADR-0014)? */
  imUmzug: boolean
}

const gilt = (e: Eintrag) => e.stand.status === 'aktiv' || e.stand.status === 'vorgeschlagen'

export async function leseGrundlagen(db: D1Database, userId: string): Promise<Grundlagen> {
  const store = new TrainingsbuchStore(db)
  const [eintraege, fassungen, legacy, imUmzug] = await Promise.all([
    store.eintraege(userId),
    store.fassungen(userId),
    new SteuerungStore(db).getPlan(userId),
    new Trainingsbuch(db, userId).imUmzug(),
  ])

  const mitFassungen = (e: Eintrag): WochenEintrag => ({ eintrag: e, fassungen: fassungen.get(e.id) ?? ([] as Fassung[]) })
  const ohneWoche = eintraege
    .filter(e => e.stand.woche === null)
    .sort((a, b) => lieferGruppe(a.art).reihenfolge - lieferGruppe(b.art).reihenfolge || a.nr - b.nr)

  const gruppen: GrundlagenGruppe[] = []
  for (const e of ohneWoche) {
    const name = lieferGruppe(e.art).gruppe
    let gruppe = gruppen.at(-1)
    if (gruppe?.gruppe !== name) {
      gruppe = { gruppe: name, geltend: [], frueher: [] }
      gruppen.push(gruppe)
    }
    ;(gilt(e) ? gruppe.geltend : gruppe.frueher).push(mitFassungen(e))
  }

  return { gruppen, legacy: legacy.trim() ? legacy : null, imUmzug }
}

/**
 * Die Titel der Wochenköpfe je Woche, für die Zeile über einer Woche auf Startseite und
 * Körperdaten-Wochenliste. Fehlt einer, nimmt das Web den Auszug aus dem alten Markdown.
 */
export async function wochenkoepfe(db: D1Database, userId: string): Promise<Map<string, string>> {
  const eintraege = await new TrainingsbuchStore(db).eintraege(userId)
  return new Map(eintraege
    .filter(e => traegtWochenstatus(e.art) && e.stand.woche !== null && e.stand.status !== 'verworfen')
    .map(e => [e.stand.woche!, e.stand.titel]))
}
