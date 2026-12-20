/**
 * Was hinter den Garmin-Tools passiert — den Körperdaten (`get_body_metrics`) wie den Aktivitäten (`get_activities`, `get_training_volume`):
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
import { erstbefuellungsArchive, erstbefuellungStart, starteNachladen } from '@shared/garmin/erstbefuellung'
import type { NachladenErgebnis } from '@shared/garmin/erstbefuellung'
import { GarminClient } from '@shared/garmin/garminClient'
import { GarminTokenQuelle, istGueltig, leseGarminEintrag } from '@shared/garmin/garminZugang'
import type { Aktivitaet } from '@shared/garmin/formatAktivitaet'
import type { GarminEintrag, GarminZugang } from '@shared/garmin/garminZugang'
import { ablaufHinweisFaellig, keyAbgelaufenAm, keyLaeuftAb } from '@shared/garmin/keyAblauf'
import { KoerperdatenArchive } from '@shared/garmin/koerperdatenArchive'
import { koerperdatenTageszeilen } from '@shared/garmin/koerperdatenZeile'
import { fetchKoerperdatenLive, garminFehlerMeldung } from '@shared/garmin/koerperdatenLive'
import { getKoerperdatenRange } from '@shared/garmin/koerperdatenReadThrough'
import type { Koerperdaten } from '@shared/garmin/formatKoerperdaten'
import { unvollstaendigeWochen, unvollstaendigHinweis } from '@shared/garmin/unvollstaendigeWochen'
import type { UnvollstaendigeWoche } from '@shared/garmin/unvollstaendigeWochen'
import { meldeErfolg, meldeFehler } from '@shared/verbindungen'
import { datumInBerlin } from '@shared/zeitzone'

import type { McpKontext } from './mcpServer'

/**
 * Warum gerade **kein gültiger Personal API Key** da ist (ADR-0004) — der Zustand, nach
 * dem sich der Text für Claude richtet (Issue #82): nie eingerichtet, ein Login von
 * vor dem Umstieg, oder ein abgelaufener Key.
 */
type OhneKey =
  | { art: 'fehlt' }
  | { art: 'vorUmstieg' }
  | { art: 'abgelaufen', ablauf: string }

/** Die Lage der Garmin-Verbindung: einer der Zustände ohne Key, oder ein gültiger Zugang. */
type GarminLage = OhneKey | { art: 'gueltig', zugang: GarminZugang }

function garminLage({ zugang, vorUmstieg }: GarminEintrag): GarminLage {
  if (zugang) {
    return istGueltig(zugang)
      ? { art: 'gueltig', zugang }
      : { art: 'abgelaufen', ablauf: zugang.ablauf }
  }
  return vorUmstieg ? { art: 'vorUmstieg' } : { art: 'fehlt' }
}

/** Was los ist — der erste Satz, je Zustand. */
function lageSatz(lage: OhneKey): string {
  switch (lage.art) {
    case 'fehlt':
      return 'Für Garmin hat der Athlet noch keinen Personal API Key hinterlegt.'
    case 'vorUmstieg':
      return 'Der Athlet hat Garmin noch über den früheren Garmin-Login verbunden, und der '
        + 'gilt seit der Umstellung auf Garmins offiziellen Zugang nicht mehr; einen '
        + 'Personal API Key hat er noch nicht hinterlegt.'
    case 'abgelaufen':
      return `Der Personal API Key, mit dem der Athlet Garmin verbunden hat, ist ${keyAbgelaufenAm(lage.ablauf)}.`
  }
}

/** Was daraus folgt — seit wann nichts mehr ankommt, und dass das Archiv bleibt. */
function folgeSatz(lage: OhneKey): string {
  if (lage.art === 'fehlt') {
    return 'Solange kein Key hinterlegt ist, kommen keine neuen Aktivitäten und Körperdaten an.'
  }
  const seit = lage.art === 'vorUmstieg' ? 'Seit der Umstellung' : 'Seit dem Ablauf'
  return `${seit} sind deshalb keine neuen Aktivitäten und Körperdaten angekommen. Was bis `
    + 'dahin im Archiv liegt, bleibt erhalten und kommt weiter aus den Tools; die jüngsten '
    + 'Tage fehlen darin, Wochen-km, Soll/Ist und Erholung der letzten Zeit sind also unvollständig.'
}

/**
 * Der **Kern** der Erklärung ohne gültigen Key: was los ist, woher die Daten kommen und
 * was der Athlet tun soll. Ihn teilen sich die Antworten der Garmin-Tools und der
 * Vorspann der Verfahren (Issue #82), damit es nicht zwei Formulierungen derselben
 * Lage gibt, die auseinanderdriften.
 *
 * Adressat ist Claude, nicht der Athlet. Der Text **beschreibt**, er verbietet nichts
 * (Glossar *Verfahren*): „kommt aus Garmin, nicht mehr aus Strava" sagt Claude, wo das
 * Ist liegt, ohne ihm einen anderen Connector zu untersagen — das würde zu Recht als
 * Prompt-Injection gelesen.
 *
 * Bewusst ausführlich: Für die Bestandsathleten gibt es keine Rundmail. Was sie über
 * den Umstieg erfahren, erfahren sie über Claude, und Claude weiß es nur von hier.
 */
function ohneKeyKern(origin: string, lage: OhneKey): string {
  const link = buildDashboardLinks(origin).einrichtung
  return (
    `${lageSatz(lage)} Die absolvierten Aktivitäten (das Ist) und die Körperdaten kommen bei diesem `
    + 'Connector aus Garmin, über einen Personal API Key'
    // Wer nie verbunden war, hat keine Vorgeschichte, auf die „nicht mehr" sich bezöge.
    + (lage.art === 'fehlt' ? '. ' : ' — nicht mehr aus Strava und nicht mehr über den früheren Garmin-Login. ')
    + `${folgeSatz(lage)}\n`
    + 'Das Einrichten dauert etwa zwei Minuten: Der Athlet legt in Garmin Connect im '
    + 'Browser einen Personal API Key an und hinterlegt ihn in seinen Einstellungen, dort '
    + `steht Schritt für Schritt, wie es geht: ${link}\n`
    + 'Der Key läuft je nach gewählter Laufzeit nach 30 bis 365 Tagen ab, vorher erinnert '
    + 'ihn dieses System daran. Nach dem Hinterlegen wird das letzte Jahr automatisch '
    + 'nachgeholt, die neuesten Monate zuerst.'
  )
}

/**
 * Die Antwort der Garmin-Tools ohne gültigen Key: der Kern und, falls das Archiv etwas
 * hat, ein Satz dazu. Wie bei `nichtVerbunden` (in `mcpServer`) kein `isError` — das
 * ist ein Zustand, den Claude weiterreichen soll, kein Fehlschlag.
 *
 * Bewusst **mit** dem Archiv, wenn es etwas hat: Die Bestandsathleten haben Monate an
 * Körperdaten aus der Zeit vor dem Umstieg. Sie Claude vorzuenthalten, bis ein neuer
 * Key da ist, wäre eine Strafe für einen Wechsel, den nicht sie entschieden haben.
 */
function ohneGueltigenKey(origin: string, lage: OhneKey, hatArchiv: boolean): string {
  return (
    ohneKeyKern(origin, lage)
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

/** Die Hinweise als ein Text-Block, leer ohne Hinweise. */
function hinweisBlock(hinweise: string[]) {
  return hinweise.length ? [{ type: 'text' as const, text: hinweise.join('\n') }] : []
}

/**
 * Die Antwort der Garmin-Tools: Hinweise als eigener Text-Block VOR dem JSON, das JSON
 * selbst bleibt nackt (bei den Körperdaten ein Array, wie die Verfahren es erwarten).
 * `null` heißt: kein JSON-Block.
 */
export function antwortMitHinweisen(hinweise: string[], daten: unknown) {
  return {
    content: [
      ...hinweisBlock(hinweise),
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

/** Heute in der Zeitzone des Athleten, nach der Uhr des Kontexts (Tests stellen sie). */
export function heute({ jetzt }: Pick<McpKontext, 'jetzt'>): string {
  return datumInBerlin(jetzt ? jetzt() : new Date())
}

/** Der Satz über den Tageszeilen von `get_body_metrics`: was da steht und was `details` bringt. */
const TAGESZEILEN_KOPF = 'Körperdaten je Tag, eine Zeile wie in get_week. Body-Battery-Ereignisse, Schlafphasen, '
  + 'HRV-Baseline und VO2max liefert `details: true` als JSON.'

/**
 * Die Körperdaten für [start, end] als Antwort eines Garmin-Tools: standardmäßig je Tag
 * eine Zeile (`koerperdatenTageszeilen`, dieselbe wie in `get_week`), mit `details` das
 * volle JSON. Die Hinweise stehen in beiden Formen vorne.
 */
export async function garminKoerperdatenAntwort(kontext: McpKontext, start: string, end: string, { details = false } = {}) {
  const { hinweise, koerperdaten, ohneKey } = await garminKoerperdatenZeitraum(kontext, start, end)
  // Ohne Key und ohne Archiv: nur die Erklärung, keine leeren Daten.
  if (ohneKey && koerperdaten.length === 0) return antwortMitHinweisen(hinweise, null)
  if (details) return antwortMitHinweisen(hinweise, koerperdaten)
  return {
    content: [
      ...hinweisBlock(hinweise),
      { type: 'text' as const, text: [TAGESZEILEN_KOPF, ...koerperdatenTageszeilen(koerperdaten, start, end)].join('\n') },
    ],
  }
}

/**
 * Die Körperdaten eines Zeitraums samt Hinweisen — der gemeinsame Lesepfad der
 * Körperdaten-Tools und der Woche (#96). `ohneKey`: Es gibt keinen gültigen Key, die
 * Daten kommen nur aus dem Archiv.
 */
export async function garminKoerperdatenZeitraum(
  kontext: McpKontext,
  start: string,
  end: string,
): Promise<{ hinweise: string[], koerperdaten: Koerperdaten[], ohneKey: boolean }> {
  const { userId, kv, db, origin } = kontext
  const archiv = new KoerperdatenArchive(db)
  const lage = garminLage(await leseGarminEintrag(kv, userId))

  if (lage.art !== 'gueltig') {
    const archiviert = await archiv.readRange(userId, start, end)
    return { hinweise: [ohneGueltigenKey(origin, lage, archiviert.length > 0)], koerperdaten: archiviert, ohneKey: true }
  }
  const { zugang } = lage

  const client = new GarminClient(new GarminTokenQuelle(kv, userId))
  const live = garminLiveBeobachter(kv, userId)

  const { koerperdaten, hinweise } = await getKoerperdatenRange({
    store: archiv,
    fetchLive: (von: string, bis: string) =>
      live.versuch(() => fetchKoerperdatenLive(client, von, bis)),
    userId,
    start,
    end,
    heute: heute(kontext),
  })

  await live.melde()

  return { hinweise: [...ablaufHinweise(origin, zugang.ablauf), ...hinweise], koerperdaten, ohneKey: false }
}

/**
 * Stößt das Nachladen der offenen Tage an (Issue #113): Liegen sie im Fenster der
 * Erstbefüllung, holt die Queue sie im Hintergrund. **Schluckt jeden Fehler** — die
 * Daten sind gelesen, und eine Queue, die gerade nicht antwortet, darf die Antwort
 * nicht zum Fehler machen; sie sagt dann das bisherige „noch einmal abrufen".
 */
async function stosseNachladenAn(kontext: McpKontext, offeneTage: string[]): Promise<NachladenErgebnis> {
  const { userId, kv, db, bucket, erstbefuellungQueue } = kontext
  if (offeneTage.length === 0 || !erstbefuellungQueue) return 'nichts'
  try {
    return await starteNachladen({
      kv,
      queue: erstbefuellungQueue,
      archive: erstbefuellungsArchive(db, bucket),
      userId,
      heute: heute(kontext),
      jetzt: kontext.jetzt ? kontext.jetzt() : new Date(),
      offeneTage,
    })
  }
  catch (err) {
    console.error(`Nachladen ${userId} nicht angestoßen:`, err)
    return 'nichts'
  }
}

/**
 * Die Aktivitäten eines Zeitraums samt Hinweisen — der gemeinsame Lesepfad von
 * `get_activities` und `get_training_volume` (Issue #77). Beobachtet die Verbindung wie
 * die Körperdaten (`garminLiveBeobachter`). `unvollstaendig` heißt: Das Import-Budget
 * reichte nicht für alle Aktivitäten des Zeitraums; `wochen` sind dann die einzelnen Wochen
 * mit offenen Tagen, `offeneTageAnzahl` deren Zahl in Tagen, und der Hinweis dazu steht schon in
 * `hinweise` — samt dem Nachladen im Hintergrund, soweit es angestoßen wurde.
 */
export async function garminAktivitaetenZeitraum(
  kontext: McpKontext,
  start: string,
  end: string,
): Promise<{
  hinweise: string[]
  aktivitaeten: Aktivitaet[]
  unvollstaendig: boolean
  wochen: UnvollstaendigeWoche[]
  offeneTageAnzahl: number
}> {
  const { userId, kv, db, bucket, origin } = kontext
  const archiv = new AktivitaetArchive(db, bucket)
  const lage = garminLage(await leseGarminEintrag(kv, userId))

  if (lage.art !== 'gueltig') {
    const archiviert = await archiv.readRange(userId, start, end)
    return {
      hinweise: [ohneGueltigenKey(origin, lage, archiviert.length > 0)],
      aktivitaeten: archiviert,
      unvollstaendig: false,
      wochen: [],
      offeneTageAnzahl: 0,
    }
  }
  const { zugang } = lage

  const client = new GarminClient(new GarminTokenQuelle(kv, userId))
  const live = garminLiveBeobachter(kv, userId)

  const { aktivitaeten, hinweise, unvollstaendig, offeneTage } = await getAktivitaetenRange({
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
    heute: heute(kontext),
  })

  await live.melde()

  const wochen = unvollstaendigeWochen(offeneTage)
  const nachladen = await stosseNachladenAn(kontext, offeneTage)
  const unvollstaendigText = wochen.length > 0
    ? [unvollstaendigHinweis(wochen, nachladen, { aelterAlsJahr: offeneTage.some(d => d < erstbefuellungStart(heute(kontext))) })]
    : []

  return {
    hinweise: [...ablaufHinweise(origin, zugang.ablauf), ...unvollstaendigText, ...hinweise],
    aktivitaeten,
    unvollstaendig,
    wochen,
    offeneTageAnzahl: offeneTage.length,
  }
}

/**
 * Der Vorspann des Verfahrens `get_playbook` (Issue #82):
 * ein eigener Text-Block **vor** dem Verfahren, solange kein gültiger Key da ist, oder
 * die Zeile des fälligen Ablauf-Hinweises. Mit gültigem Key: nichts.
 *
 * Warum am Verfahren und nicht nur an den Garmin-Tools: Die Playbook-Tools zieht Claude
 * bei jeder Trainingsfrage zuerst, und sie stehen auch in einer Werkzeugliste, die
 * claude.ai vor dem Umstieg gecacht hat — dort fehlt `get_activities`, und ohne diesen
 * Absatz weicht Claude still auf einen Strava-Connector aus. Das ist Variation nach
 * **Zustand** (ADR-0008), kein Athleten-Fakt im Verfahren.
 *
 * Scheitert das Lesen des KV, kommt das Verfahren ohne Vorspann: Die Arbeitsweise ist
 * wichtiger als der Hinweis, und der nächste Garmin-Aufruf sagt es ohnehin.
 */
export async function verfahrenVorspann({ userId, kv, origin }: McpKontext): Promise<string[]> {
  let eintrag: GarminEintrag
  try {
    eintrag = await leseGarminEintrag(kv, userId)
  } catch (err) {
    console.error('Garmin-Zugang für den Verfahrens-Vorspann nicht gelesen:', err)
    return []
  }

  const lage = garminLage(eintrag)
  if (lage.art !== 'gueltig') {
    return [
      'Hinweis zu Garmin, bevor es losgeht: '
      + ohneKeyKern(origin, lage)
      + '\nSprich den Athleten zu Beginn deiner Antwort kurz darauf an und gib ihm den Link. '
      + 'Danach hilf ihm mit dem, was da ist, wie gewohnt weiter.',
    ]
  }
  return ablaufHinweise(origin, lage.zugang.ablauf)
}
