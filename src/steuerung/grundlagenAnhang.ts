/**
 * Die geltenden Grundlagen im Anhang der Verfahren (ADR-0012, Nachtrag #112): nach den
 * Gruppen der Registry, jeder Block mit seiner Lage, und was erst in einem kommenden
 * Block gilt, unter diesem statt bei den geltenden Einträgen.
 *
 * Zwei Formen aus einem Aufbau: **kompakt** für `get_playbook` — welche Art ganz und
 * welche als eine Zeile steht, sagt die Registry (`imVerfahren`) — und **voll** für
 * `get_training_foundations`, das mitten im Gespräch und beim Prüfen im Umzug das Ganze
 * braucht.
 *
 * Hier wird die Art Block beim Namen genannt: Die Lage und das „Gilt ab“ hängen am
 * Block als Zeitraum (`von_kw`, `bis_kw`, Verweis `block`), nicht an einer Eigenschaft,
 * die mehrere Arten teilen könnten. Was ganz steht, entscheidet dagegen die Registry.
 *
 * Termine tragen ihre Lage aus dem Stichtag (`zeitraumInTagen` in der Registry).
 *
 * Rein: kein D1, keine Uhr. Der Stichtag kommt herein.
 */

import { beschreibung, inGruppen, lieferGruppe, verfahrensform } from './arten'
import type { Eintrag } from './arten'
import { isoWoche } from '../garmin/isoWoche'
import { blockLage, terminLage } from './lage'
import type { Lage } from './lage'
import { eintragsBlock, kompakteZeile, sortiert, untereinander } from './lieferformat'

export interface Anhangsform {
  /** Der Stichtag, `YYYY-MM-DD`: Er und seine Woche entscheiden, welcher Block und Termin läuft. */
  heute: string
  /** Kompakt nach der Registry (`get_playbook`) oder alles voll (`get_training_foundations`). */
  kompakt: boolean
}

/**
 * Die Grundlagen als Markdown, je Gruppe mit Überschrift (`## Regeln`). `grundlagen` sind
 * die geltenden Einträge ohne Woche, nur Arten, die ins Verfahren gehören.
 */
export function grundlagenMarkdown(grundlagen: Eintrag[], { heute, kompakt }: Anhangsform): string {
  const kw = isoWoche(heute)
  const lage = new Map<string, Lage | null>([
    ...grundlagen.filter(e => e.art === 'block').map(e => [e.id, blockLage(e.stand, kw)] as const),
    ...grundlagen.filter(e => beschreibung(e.art)?.zeitraumInTagen).map(e => [e.id, terminLage(e.stand, heute)] as const),
  ])
  const kommend = (e: Eintrag) => e.stand.block !== null && lage.get(e.stand.block) === 'kommt'

  const ganz = (e: Eintrag) => {
    if (!kompakt) return true
    const form = verfahrensform(e.art)
    return form === 'voll' || (form === 'voll-solange-laufend' && lage.get(e.id) === 'läuft')
  }
  const darstellen = (e: Eintrag) => {
    const zusatz = { lage: lage.get(e.id) ?? null }
    return ganz(e) ? eintragsBlock(e, undefined, zusatz) : kompakteZeile(e, zusatz)
  }

  // Was erst in einem kommenden Block gilt, je Block in der Reihenfolge seines Beginns.
  // Kompakt steht es als Zeile da, auch eine Regel: Sie gilt noch nicht.
  const kommendeBloecke = grundlagen.filter(e => e.art === 'block' && lage.get(e.id) === 'kommt')
    .sort((a, b) => String(a.stand.von_kw).localeCompare(String(b.stand.von_kw)))
  const abschnitteAb = kommendeBloecke.flatMap((block) => {
    const glieder = sortiert(grundlagen.filter(e => e.stand.block === block.id))
    if (glieder.length === 0) return []
    return [
      `## Gilt ab ${block.stand.von_kw}: ${block.stand.titel} (${block.id})`,
      'Gilt erst, wenn dieser Block beginnt, und noch nicht jetzt.',
      untereinander(glieder.map(e => (kompakt ? kompakteZeile(e, { mitArt: true }) : eintragsBlock(e)))),
    ]
  })

  const BLOECKE = lieferGruppe('block').gruppe
  return inGruppen(sortiert(grundlagen.filter(e => !kommend(e))), e => e.art)
    .flatMap(({ gruppe, glieder }) => [
      `## ${gruppe}`,
      untereinander(glieder.map(darstellen)),
      ...(gruppe === BLOECKE ? abschnitteAb : []),
    ])
    .join('\n\n')
}
