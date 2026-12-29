/**
 * *Zu klären* (Glossar, Spec #94): was im Trainingsbuch aufgeräumt werden muss, vom
 * Server berechnet, damit Claude nicht von selbst daran denken muss. Der Block steht in
 * der Verfahrensantwort vor den Grundlagen und schreibt nichts — Claude klärt im Gespräch.
 *
 * Welche Hinweise an welcher Art hängen, steht in der Art-Registry (`zuKlaeren` je Art,
 * ADR-0015); hier steht nur, wie jeder Hinweis gerechnet wird. Der Hinweis auf lange
 * Vorgeschlagenes gilt für jede Art, das fällige *Aufräumen* dem Buch als Ganzem.
 *
 * Rein: kein D1, keine Uhr. „Heute“ kommt als Berliner Kalendertag herein, Kalenderwoche
 * und Frist dazu aus `isoWoche`, dem einen Ort dieser Rechnung (GLOSSARY-MAP).
 */

import { isoWoche, tageVor } from '../garmin/isoWoche'
import { ARTEN_BESCHRIEBEN } from './arten'
import { blockLage } from './lage'
import type { Eintrag, Fassung, ZuKlaerenHinweis } from './arten'
import { standDatum } from './lieferformat'
import { zahl } from '../zahl'

/**
 * Nach so vielen Tagen ist ein Vorschlag liegen geblieben. Eine Woche: Ein Vorschlag, der
 * länger nicht gilt, steuert nichts mehr und verstopft nur den Anhang (Abnahme vor dem
 * prod-Release, Dezember 2026; bis dahin 14).
 */
export const VORGESCHLAGEN_HOECHSTENS_TAGE = 7

/** So viele Tage nach dem letzten *Aufräumen* ist das nächste fällig. */
export const AUFRAEUMEN_NACH_TAGEN = 14

/**
 * Sind die Grundlagen im Anhang von `get_playbook` (kompakt, ohne *Zu klären* und Sperren)
 * länger als so viele Zeichen, ist das *Aufräumen* fällig, bei jedem Chat, bis sie darunter
 * liegen. Das erste umgezogene Buch hatte direkt nach dem Umzug rund 17.000 Zeichen; die Grenze lässt ihm
 * Luft für ein, zwei Blöcke, greift aber, bevor der Anhang den Kontext eines Chats spürbar
 * füllt und Doppelungen sich festsetzen.
 */
export const GRUNDLAGEN_HOECHSTENS_ZEICHEN = 20_000

/** Was die Hinweise brauchen: das ganze Buch des Athleten und den heutigen Tag. */
interface BuchAmStichtag {
  eintraege: Eintrag[]
  fassungen: Map<string, Fassung[]>
  /** Heute in Berlin, `YYYY-MM-DD`. */
  heute: string
}

/** Was *Zu klären* über das Buch hinaus wissen muss und nicht selbst rechnet. */
export interface Anhangslaenge {
  /**
   * Die Länge der Grundlagen im Anhang von `get_playbook` in Zeichen, ohne *Zu klären*
   * selbst (das steht auch im Anhang und machte die Rechnung kreisförmig).
   */
  grundlagenZeichen: number
}

/** Je Hinweis der Registry: aus einem Eintrag dieser Art eine Zeile, oder nichts. */
const HINWEISE: Record<ZuKlaerenHinweis, (e: Eintrag, buch: BuchAmStichtag) => string | null> = {
  /**
   * Ein Block, dessen letzte Woche vor der aktuellen liegt, der aber noch aktiv ist oder
   * für den noch aktive Einträge gelten: Er muss bewusst geschlossen oder verlängert
   * werden, damit nichts still weitergilt (User Story 5).
   */
  'block-vorbei': (block, { eintraege, heute }) => {
    if (blockLage(block.stand, isoWoche(heute)) !== 'vorbei') return null
    const aktive = eintraege.filter(e => e.stand.block === block.id && e.stand.status === 'aktiv').length
    if (block.stand.status !== 'aktiv' && aktive === 0) return null
    const zustand = block.stand.status === 'aktiv' ? 'ist vorbei und noch aktiv' : 'ist vorbei'
    const gelten = aktive === 1 ? '1 aktiver Eintrag gilt noch für ihn' : `${aktive} aktive Einträge gelten noch für ihn`
    return `Block „${block.stand.titel}“ (${block.id}, bis ${block.stand.bis_kw}) ${zustand}; ${gelten}. `
      + 'Schließen, verlängern oder die Einträge in den nächsten Block übernehmen.'
  },
  /**
   * Ein gelaufenes Rennen ohne `ergebnis`: Das Ergebnis fehlt noch, und gelaufene Rennen
   * bilden die Rennhistorie (User Story 8). Seit #112 zählt nur das Feld, nicht mehr eine
   * Fassung nach dem Renntag: Ein Ergebnis im Text sieht die kompakte Zeile der
   * Verfahrensantwort nicht. Ein verworfenes Rennen ist nie gelaufen.
   */
  'rennen-gelaufen': (rennen, { heute }) => {
    const renntag = rennen.stand.datum?.slice(0, 10)
    if (!renntag || renntag >= heute || rennen.stand.status === 'verworfen' || rennen.stand.ergebnis) return null
    return `Rennen „${rennen.stand.titel}“ (${rennen.id}, ${renntag}) ist gelaufen, ohne Ergebnis. `
      + 'Die gelaufene Zeit als `ergebnis` eintragen, dazu `distanz_km`, falls sie fehlt.'
  },
  /**
   * Eine vergangene Woche — vor der aktuellen —, deren Wochenkopf nicht erledigt ist: Der
   * Status der Woche ist der ihres Kopfs (Glossar *Wochenkopf*), sie gälte sonst als noch
   * laufend oder als Entwurf. Ein verworfener Kopf zählt nicht, er ist nie einer gewesen.
   */
  'woche-offen': (kopf, { heute }) => {
    const { woche, status, titel } = kopf.stand
    if (!woche || woche >= isoWoche(heute) || status === 'erledigt' || status === 'verworfen') return null
    return `Woche ${woche} ist vorbei, ihr Wochenkopf „${titel}“ (${kopf.id}) ist ${status}. `
      + 'Mit einem Rückblick abschließen und den Wochenkopf auf erledigt setzen.'
  },
}

/**
 * Seit wann ein vorgeschlagener Eintrag vorgeschlagen ist: der Tag der Fassung, mit der
 * er zuletzt auf *vorgeschlagen* gewechselt ist. Ein neuer Text ändert daran nichts.
 */
function vorgeschlagenSeit(fassungen: Fassung[]): string | null {
  let seit: Fassung | undefined
  for (const f of fassungen) {
    if (f.stand.status !== 'vorgeschlagen') seit = undefined
    else if (!seit) seit = f
  }
  return seit ? standDatum(seit.zeitpunkt) : null
}

/**
 * Ist das *Aufräumen* fällig? Ja, wenn das letzte mindestens `AUFRAEUMEN_NACH_TAGEN` her ist
 * (ohne eines zählt der Tag der ersten Fassung der Konfiguration, damit es nicht gleich
 * nach dem Umzug fällig ist) oder die Grundlagen länger sind als
 * `GRUNDLAGEN_HOECHSTENS_ZEICHEN`. Ohne Konfiguration zählt nur die Länge. Eine Zeile mit
 * den Gründen, oder nichts.
 */
function aufraeumenFaellig({ eintraege, fassungen, heute }: BuchAmStichtag, { grundlagenZeichen }: Anhangslaenge): string | null {
  const gruende: string[] = []
  const konfiguration = eintraege.find(e => e.art === 'konfiguration' && e.stand.status !== 'verworfen')
  const erste = konfiguration ? fassungen.get(konfiguration.id)?.[0] : undefined
  const seit = konfiguration?.stand.aufgeraeumt ?? (erste ? standDatum(erste.zeitpunkt) : null)
  if (seit && seit <= tageVor(heute, AUFRAEUMEN_NACH_TAGEN)) {
    gruende.push(konfiguration!.stand.aufgeraeumt
      ? `Zuletzt aufgeräumt am ${seit}, vor mindestens ${AUFRAEUMEN_NACH_TAGEN} Tagen.`
      : `Das Buch wurde noch nie aufgeräumt, die Konfiguration besteht seit ${seit}, also seit mindestens ${AUFRAEUMEN_NACH_TAGEN} Tagen.`)
  }
  if (grundlagenZeichen > GRUNDLAGEN_HOECHSTENS_ZEICHEN) {
    gruende.push(`Die Grundlagen im Anhang sind ${zahl(grundlagenZeichen)} Zeichen lang, die Grenze ist ${zahl(GRUNDLAGEN_HOECHSTENS_ZEICHEN)}.`)
  }
  if (gruende.length === 0) return null
  return `Aufräumen fällig: ${gruende.join(' ')} Schlag es dem Athleten vor und geh nach dem Abschnitt „Aufräumen“ im Verfahren vor.`
}

/**
 * Die Zeilen unter *Zu klären*, je eine je Hinweis: erst die Hinweise der Arten in der
 * Reihenfolge der Registry, dann lange Vorgeschlagenes, zuletzt ein fälliges Aufräumen.
 * Leer, wenn nichts zu klären ist.
 */
export function zuKlaeren(eintraege: Eintrag[], fassungen: Map<string, Fassung[]>, heute: string, anhang: Anhangslaenge): string[] {
  const buch: BuchAmStichtag = { eintraege, fassungen, heute }
  const zeilen: string[] = []

  const nachReihenfolge = Object.entries(ARTEN_BESCHRIEBEN).sort(([, a], [, b]) => a.reihenfolge - b.reihenfolge)
  for (const [art, b] of nachReihenfolge) {
    if (!b.zuKlaeren) continue
    for (const e of eintraege.filter(e => e.art === art)) {
      const zeile = HINWEISE[b.zuKlaeren](e, buch)
      if (zeile) zeilen.push(zeile)
    }
  }

  const frist = tageVor(heute, VORGESCHLAGEN_HOECHSTENS_TAGE)
  for (const e of eintraege.filter(e => e.stand.status === 'vorgeschlagen')) {
    const seit = vorgeschlagenSeit(fassungen.get(e.id) ?? [])
    if (seit && seit < frist) {
      zeilen.push(`„${e.stand.titel}“ (${e.id}, ${e.art}) ist seit ${seit} vorgeschlagen. Mit dem Athleten annehmen oder verwerfen.`)
    }
  }

  const aufraeumen = aufraeumenFaellig(buch, anhang)
  if (aufraeumen) zeilen.push(aufraeumen)

  return zeilen
}
