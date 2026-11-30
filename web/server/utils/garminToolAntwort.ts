/**
 * Was hinter den Garmin-Tools passiert — den Körperdaten (`get_body_metrics`,
 * `get_body_metrics_range`) wie den Aktivitäten (`get_activities`, `get_training_load`):
 * Zugang prüfen, archive-first lesen, live nachladen, die Verbindung dabei beobachten
 * und die Hinweise für Claude dazuschreiben.
 *
 * Aus `mcpServer.ts` herausgezogen (Issue #79): Dort bleibt die Tool-Registrierung,
 * also Name, Beschreibung und Schema. Seit ADR-0004 hängt an den Garmin-Tools
 * deutlich mehr Garmin-Wissen — Personal API Key, Ablauf-Hinweis, Archiv ohne Key —,
 * und das gehört nicht zwischen die Registrierungen der übrigen Kontexte.
 */

import { buildDashboardLinks } from '@shared/dashboardLink'
import { AktivitaetArchive } from '@shared/garmin/aktivitaetArchive'
import { getAktivitaetenRange, IMPORT_JE_ABRUF } from '@shared/garmin/aktivitaetenReadThrough'
import { importiereAktivitaeten } from '@shared/garmin/aktivitaetImport'
import { GarminClient } from '@shared/garmin/garminClient'
import { GarminTokenQuelle, istGueltig, leseGarminZugang } from '@shared/garmin/garminZugang'
import { ablaufHinweisFaellig, keyAbgelaufenAm, keyLaeuftAb } from '@shared/garmin/keyAblauf'
import { KoerperdatenArchive } from '@shared/garmin/koerperdatenArchive'
import { fetchKoerperdatenLive, garminFehlerMeldung } from '@shared/garmin/koerperdatenLive'
import { getKoerperdatenRange } from '@shared/garmin/koerperdatenReadThrough'
import { meldeErfolg, meldeFehler } from '@shared/verbindungen'
import { heuteInBerlin } from '@shared/zeitzone'

import type { McpKontext } from './mcpServer'

/**
 * Die Antwort der Garmin-Tools, wenn **kein gültiger Personal API Key** hinterlegt ist
 * (ADR-0004): nie eingerichtet, ein Login von vor dem Umstieg, oder abgelaufen.
 *
 * Adressat ist Claude: was der Athlet tun muss, und wo. Wie bei `nichtVerbunden` (in
 * `mcpServer`) kein `isError` — das ist ein Zustand, den Claude weiterreichen soll,
 * kein Fehlschlag.
 *
 * Bewusst **mit** dem Archiv, wenn es etwas hat: Die Bestandsathleten haben Monate an
 * Körperdaten aus der Zeit vor dem Umstieg. Sie Claude vorzuenthalten, bis ein neuer
 * Key da ist, wäre eine Strafe für einen Wechsel, den nicht sie entschieden haben.
 */
function ohneGueltigenKey(
  origin: string,
  ablauf: string | null,
  hatArchiv: boolean,
  was: 'Körperdaten' | 'Aktivitäten',
): string {
  const link = buildDashboardLinks(origin).einrichtung
  const grund = ablauf
    ? `Der Personal API Key, mit dem der Athlet Garmin verbunden hat, ist ${keyAbgelaufenAm(ablauf)}`
    : 'Für Garmin ist kein Personal API Key hinterlegt'
  return (
    `${grund} — deshalb kommen gerade keine neuen ${was} an. `
    + 'Der Athlet legt in Garmin Connect einen Personal API Key an und trägt ihn in seinen '
    + `Einstellungen ein, dort steht auch die Anleitung: ${link}`
    + (hatArchiv
      ? '\nGeliefert wird unten, was schon archiviert ist; die letzten Tage fehlen darin möglicherweise.'
      : '')
  )
}

/**
 * Die Zeile, die Claude ab `ABLAUF_HINWEIS_TAGE` vor Ablauf des Keys mitbekommt —
 * damit es den Athleten darauf anspricht, bevor das Archiv still aufhört zu wachsen.
 */
function ablaufHinweis(origin: string, ablauf: string): string {
  return (
    `Hinweis für das Gespräch: Der Garmin Personal API Key des Athleten ${keyLaeuftAb(ablauf)}. `
    + 'Sprich ihn darauf an: Er legt in Garmin Connect einen neuen Key an und hinterlegt ihn hier: '
    + `${buildDashboardLinks(origin).einrichtung}`
  )
}

/** Der Ablauf-Hinweis als Liste — leer, solange er nicht fällig ist. */
function ablaufHinweise(origin: string, ablauf: string): string[] {
  return ablaufHinweisFaellig(ablauf) ? [ablaufHinweis(origin, ablauf)] : []
}

/**
 * Die Antwort der Garmin-Tools: Hinweise als eigener Text-Block VOR dem JSON, das JSON
 * selbst bleibt nackt (bei den Körperdaten ein Array, wie die Verfahren es erwarten).
 * `null` heißt: kein JSON-Block.
 */
export function antwortMitHinweisen(hinweise: string[], daten: unknown) {
  return {
    content: [
      ...(hinweise.length ? [{ type: 'text' as const, text: hinweise.join('\n') }] : []),
      ...(daten !== null ? [{ type: 'text' as const, text: JSON.stringify(daten, null, 2) }] : []),
    ],
  }
}

/**
 * Der zweite Zustand aus Issue #44 für die Garmin-Tools, von Hand statt über
 * `beobachte`: Die Read-Throughs werfen nicht, sie sammeln gescheiterte Abrufe als
 * Hinweise ein (archive-first, ADR-0001). Beobachtet wird deshalb der Live-Pfad selbst.
 *
 * Die Auswertung ist bewusst asymmetrisch: **ein** geglückter Abruf beweist, dass die
 * Verbindung trägt; kaputt ist sie erst, wenn *kein* Versuch durchkam. Und wo gar nicht
 * live geholt wurde (alles im Archiv), sagt der Aufruf über die Verbindung nichts aus —
 * dann bleibt der Marker, wie er war.
 */
function garminLiveBeobachter(kv: KVNamespace, userId: string) {
  let versuche = 0
  let erfolge = 0
  let letzterFehler: unknown = null
  return {
    /** Einen Live-Abruf ausführen und mitzählen; Fehler werden weitergeworfen. */
    async versuch<T>(abruf: () => Promise<T>): Promise<T> {
      versuche++
      try {
        const ergebnis = await abruf()
        erfolge++
        return ergebnis
      } catch (err) {
        letzterFehler = err
        throw err
      }
    },
    /**
     * Den Fehler-Marker nach der Regel oben setzen oder löschen — **best-effort**
     * (Issue #81): Die Daten sind dann schon geholt und archiviert. Ein KV, das bei
     * parallelen Tool-Aufrufen mit 429 antwortet, darf die Antwort nicht zum Fehler
     * machen; der nächste Aufruf meldet ohnehin neu.
     */
    async melde(): Promise<void> {
      if (versuche === 0) return
      try {
        await (erfolge > 0
          ? meldeErfolg(kv, userId, 'garmin')
          : meldeFehler(kv, userId, 'garmin', garminFehlerMeldung(letzterFehler)))
      } catch (err) {
        console.error(`Garmin-Fehler-Marker ${userId} nicht geschrieben:`, err)
      }
    },
  }
}

/** Die Körperdaten für [start, end] als Antwort eines Garmin-Tools. */
export async function garminKoerperdatenAntwort(
  { userId, kv, db, origin }: McpKontext,
  start: string,
  end: string,
) {
  const archiv = new KoerperdatenArchive(db)
  const zugang = await leseGarminZugang(kv, userId)

  if (!zugang || !istGueltig(zugang)) {
    const archiviert = await archiv.readRange(userId, start, end)
    return antwortMitHinweisen(
      [ohneGueltigenKey(origin, zugang?.ablauf ?? null, archiviert.length > 0, 'Körperdaten')],
      archiviert.length ? archiviert : null,
    )
  }

  const client = new GarminClient(new GarminTokenQuelle(kv, userId))
  const live = garminLiveBeobachter(kv, userId)

  const { koerperdaten, hinweise } = await getKoerperdatenRange({
    store: archiv,
    fetchLive: (von: string, bis: string) =>
      live.versuch(() => fetchKoerperdatenLive(client, von, bis)),
    userId,
    start,
    end,
    heute: heuteInBerlin(),
  })

  await live.melde()

  return antwortMitHinweisen([...ablaufHinweise(origin, zugang.ablauf), ...hinweise], koerperdaten)
}

/**
 * Die Aktivitäten eines Zeitraums samt Hinweisen — der gemeinsame Lesepfad von
 * `get_activities` und `get_training_load` (Issue #77). Beobachtet die Verbindung wie
 * die Körperdaten (`garminLiveBeobachter`). `unvollstaendig` heißt: Das Import-Budget
 * reichte nicht für alle Aktivitäten des Zeitraums.
 */
export async function garminAktivitaetenZeitraum(
  { userId, kv, db, bucket, origin }: McpKontext,
  start: string,
  end: string,
) {
  const archiv = new AktivitaetArchive(db, bucket)
  const zugang = await leseGarminZugang(kv, userId)

  if (!zugang || !istGueltig(zugang)) {
    const archiviert = await archiv.readRange(userId, start, end)
    return {
      hinweise: [ohneGueltigenKey(origin, zugang?.ablauf ?? null, archiviert.length > 0, 'Aktivitäten')],
      aktivitaeten: archiviert,
      unvollstaendig: false,
    }
  }

  const client = new GarminClient(new GarminTokenQuelle(kv, userId))
  const live = garminLiveBeobachter(kv, userId)

  const { aktivitaeten, hinweise, unvollstaendig } = await getAktivitaetenRange({
    store: archiv,
    importiere: (von, bis, tage, hoechstens) => live.versuch(() => importiereAktivitaeten({
      quelle: client,
      store: archiv,
      userId,
      start: von,
      end: bis,
      tage,
      hoechstens,
    })),
    hoechstens: IMPORT_JE_ABRUF,
    userId,
    start,
    end,
    heute: heuteInBerlin(),
  })

  await live.melde()

  return {
    hinweise: [...ablaufHinweise(origin, zugang.ablauf), ...hinweise],
    aktivitaeten,
    unvollstaendig,
  }
}
