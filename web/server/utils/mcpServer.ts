/**
 * Die Tool-Registrierung des MCP-Servers: bündelt die drei Bounded Contexts hinter
 * einer URL (ADR-0001) und ist seit ADR-0007 die Stelle, an der aus der
 * Domänen-Bibliothek unter `src/` ein MCP-Server wird.
 *
 * Vorher lag das in `src/index.ts` an einer `McpAgent`-Unterklasse — also im
 * Durable Object. Beide sind weg: alle Tools sind reine Request/Response-Aufrufe
 * gegen KV, D1 und R2, und stateless Streamable HTTP leistet dafür funktional dasselbe.
 * `src/` bleibt dadurch eine Bibliothek ohne Framework-Bezug; die Verdrahtung mit
 * Nitro liegt hier.
 *
 * Bewusst **synchron**: der Server wird pro Request neu gebaut (stateless), also darf
 * das Bauen selbst nichts abrufen. Alles, was I/O braucht — allen voran der
 * Garmin-Client mit seinem Token-Refresh —, entsteht erst im Tool-Aufruf. So kosten
 * `initialize` und `tools/list` keinen einzigen KV-Zugriff.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { formatWorkout } from '@shared/finalsurge/formatWorkout'
import { FinalSurgeClient, login } from '@shared/finalsurge/finalSurgeClient'
import { SessionCache } from '@shared/finalsurge/sessionCache'
import { buildDashboardLinks } from '@shared/dashboardLink'
import { AktivitaetArchive } from '@shared/garmin/aktivitaetArchive'
import { getAktivitaetenRange, IMPORT_JE_ABRUF } from '@shared/garmin/aktivitaetenReadThrough'
import { importiereAktivitaeten } from '@shared/garmin/aktivitaetImport'
import { GarminClient } from '@shared/garmin/garminClient'
import { GarminTokenQuelle, istGueltig, leseGarminZugang } from '@shared/garmin/garminZugang'
import { ablaufAlsDatum, ablaufHinweisFaellig, tageBisAblauf } from '@shared/garmin/keyAblauf'
import { KoerperdatenArchive } from '@shared/garmin/koerperdatenArchive'
import { fetchKoerperdatenLive, garminFehlerMeldung } from '@shared/garmin/koerperdatenLive'
import { addDays } from '@shared/garmin/koerperdatenNachlauf'
import { getKoerperdatenRange } from '@shared/garmin/koerperdatenReadThrough'
import { trainingsUmfang } from '@shared/garmin/trainingsUmfang'
import { verlaufAusduennen } from '@shared/garmin/verlaufAusduennen'
import { PRODUKTNAME } from '@shared/produkt'
import { STARTSATZ } from '@shared/steuerung/startsatz'
import { SteuerungStore } from '@shared/steuerung/steuerungStore'
// Die Verfahrenstexte als Rohtext ins Bundle (ADR-0008). Nitro löst `.md`-Importe von
// sich aus zu einem String auf; für Vitest tut das der Plugin in web/vitest.config.ts.
import verfahrenMakro from '@shared/steuerung/verfahren/makroperiodisierung.md'
import verfahrenOnboarding from '@shared/steuerung/verfahren/onboarding.md'
import verfahrenWoche from '@shared/steuerung/verfahren/wochensteuerung.md'
import {
  beobachte,
  DATENQUELLE_NAMEN,
  istVerbunden,
  meldeErfolg,
  meldeFehler,
} from '@shared/verbindungen'
import type { Datenquelle } from '@shared/verbindungen'
import { heuteInBerlin } from '@shared/zeitzone'

/**
 * Annotations je Tool-Art (Issue #75). Ohne sie behandelt claude.ai jedes Tool als
 * potenziell schreibend und destruktiv und fragt bei jedem Aufruf nach Freigabe.
 * `openWorldHint` trennt Tools, die extern nachholen (Final Surge, Garmin), von
 * reinen Lesezugriffen auf den eigenen Store.
 */
const LESEN_EXTERN: ToolAnnotations = { readOnlyHint: true, openWorldHint: true }
const LESEN_INTERN: ToolAnnotations = { readOnlyHint: true, openWorldHint: false }
// Überschreiben ist idempotent und löscht nichts, was nicht der Aufrufer selbst ersetzt.
const SCHREIBEN: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

/** Alles, was die Tools eines Requests brauchen. */
export interface McpKontext {
  /** Der aufgelöste Athlet — seit Issue #43 aus dem Bearer-Token, nicht aus der URL. */
  userId: string
  kv: KVNamespace
  db: D1Database
  /** Die Aktivitäten-Blobs (FIT-Original, Detail-JSON, Verläufe) — seit Issue #77. */
  bucket: R2Bucket
  /**
   * Die Origin dieses Requests (`https://…`, ohne Schrägstrich am Ende) — die Basis
   * der von `get_web_links` ausgegebenen Browser-Links. Seit ADR-0007 liegen
   * MCP-Endpunkt und Weboberfläche auf **derselben** Origin, also ist sie ableitbar
   * statt konfiguriert; `WEB_BASE_URL` ist damit entfallen.
   */
  origin: string
}

const PLAN_HINT =
  'Liefert die GEPLANTEN Coach-Vorgaben aus Final Surge (Plan-Seite). ' +
  'Absolvierte Aktivitäten (das Ist) liefert get_activities aus Garmin.'

const BODY_HINT =
  'Liefert rohe KÖRPERDATEN aus Garmin (HRV-Status, Schlaf, Ruhepuls, Stress/Body ' +
  'Battery, VO2max beim Laufen) — den täglichen physiologischen Zustand. Training ' +
  'Readiness und Hauttemperatur liefert Garmin über diesen Zugang nicht; ältere Tage ' +
  'können sie noch tragen. ' +
  'Das sind NICHT die absolvierten Aktivitäten (die liefert get_activities) und NICHT der geplante ' +
  'Trainingsinhalt (Final Surge), sondern Rohwerte ohne interpretierte Tagesform.'

const AKTIVITAET_HINT =
  'Absolvierte Aktivitäten aus Garmin — das IST (archive-first; heute und gestern immer ' +
  'live). Je Aktivität Eckdaten (Typ, Start, Distanz, Zeit, Pace in min/km, Höhenmeter, ' +
  'Ø/Max-HF, Kadenz in Schritten/min beider Beine, Leistung, Kalorien), Werte der Uhr ' +
  '(Training Effect aerob/anaerob, RPE 1–10, Feel 0–100 mit 50 = normal, NP, ' +
  'Laufdynamik), Zeit in HF-Zonen 1–5 und die RUNDEN (Distanz, Zeit, Pace, Ø/Max-HF, ' +
  'Kadenz, Leistung, Höhenmeter, Intensität). Das ist NICHT der Coach-Plan (Final ' +
  'Surge) und NICHT die Körperdaten. Notizen und Beschreibungen des Athleten sind nicht ' +
  'enthalten.'

const STEUERUNG_HINT =
  'Das vom Athleten SELBST geschriebene Trainingsbuch (rohes Markdown, UTF-8, ' +
  'rein wie raus). Das ist NICHT der Coach-Plan aus Final Surge (get_planned_workouts) ' +
  'und NICHT die Körperdaten aus Garmin, sondern das eigene fortgeschriebene ' +
  'Trainingstagebuch: die Grundlagen (Ziel, Form, Paces, Phase — was länger gilt) ' +
  'plus die Wochen. Sprich gegenüber dem Athleten von „Trainingsbuch" und ' +
  '„Grundlagen"; „Steuerung" ist ein Wort aus dem Repo. ' +
  'set-Tools überschreiben das jeweilige Objekt komplett.'

const DASHBOARD_HINT =
  'Die Browser-Fläche des Athleten: die Startseite (aktueller Stand der Körperdaten), ' +
  'die Körperdaten-Verläufe (Charts, Körperdaten-Index, Wochen-Sicht, Tages-Detail), ' +
  'das Trainingsbuch zum Lesen/Editieren und die Einstellungen, in denen der Athlet ' +
  'seine Verbindungen zu Final Surge und Garmin selbst einrichtet. ' +
  'Die Links sind für alle gleich und enthalten kein Secret — wer welche Daten sieht, ' +
  'entscheidet die Anmeldung im Browser.'

/** Ein einzelner Text-Block als Tool-Antwort. */
function text(value: string) {
  return { content: [{ type: 'text' as const, text: value }] }
}

/**
 * Die Antwort eines Tools, dessen Datenquelle noch nicht verbunden ist (Issue #44).
 *
 * **Kein `isError`.** Eine fehlende Verbindung ist ein *Zustand*, kein Fehlschlag: Der
 * Athlet hat sie noch nicht eingerichtet, und das ist beim ersten Gespräch der
 * Normalfall. Als Fehler markiert würde Claude entschuldigend abbrechen, statt den
 * einen Satz weiterzureichen, der weiterhilft — den Link.
 *
 * **Keine internen Details.** Kein KV-Schlüssel, kein „user:…", kein HTTP-Status: Was
 * hier steht, liest der Athlet im Chat.
 *
 * Alle Tools bleiben dabei registriert, unabhängig vom Zustand. Sie zustandsabhängig
 * zu registrieren wäre eleganter, scheitert aber am fehlenden SSE: Ohne Durable Object
 * gibt es kein `notifications/tools/list_changed`, eine später hergestellte Verbindung
 * tauchte in Claudes gecachter Werkzeugliste nie auf, und der Athlet müsste seinen
 * Connector neu einrichten.
 */
function nichtVerbunden(quelle: Datenquelle, origin: string) {
  const name = DATENQUELLE_NAMEN[quelle]
  return text(
    `${name} ist noch nicht mit diesem Konto verbunden — deshalb gibt es dazu gerade `
    + `keine Daten. Der Athlet richtet die Verbindung hier ein: `
    + `${buildDashboardLinks(origin).einrichtung}`,
  )
}

const KW_SCHEMA = z
  .string()
  .regex(/^\d{4}-W\d{2}$/, 'kw im ISO-Format YYYY-Www, z. B. 2026-W25')
  .describe('Kalenderwoche im ISO-Format YYYY-Www (z. B. 2026-W25)')

/** Final-Surge-Kontext: per-user Zugangsdaten + gecachte Session aus dem KV. */
function registerFinalSurge(server: McpServer, { userId, kv, origin }: McpKontext): void {
  const fetchPlanned = async (start: string, end: string) => {
    if (!(await istVerbunden(kv, userId, 'finalsurge'))) {
      return nichtVerbunden('finalsurge', origin)
    }

    // `beobachte` ist der zweite Zustand aus Issue #44: Ob die hinterlegten
    // Zugangsdaten noch gelten, weiß man erst beim Benutzen — dieser Aufruf ist der
    // Beweis in die eine wie in die andere Richtung.
    return beobachte(kv, userId, 'finalsurge', async () => {
      const cache = new SessionCache(kv, userId, login)
      const raw = await new FinalSurgeClient(cache).getWorkouts(start, end)
      return text(JSON.stringify(raw.map(formatWorkout), null, 2))
    })
  }

  server.registerTool(
    'get_planned_workouts',
    {
      title: 'Coach-Plan (Zeitraum)',
      annotations: LESEN_EXTERN,
      description: `Geplante Workouts für einen expliziten Datumsbereich. ${PLAN_HINT}`,
      inputSchema: {
        start_date: z.string().describe('Startdatum YYYY-MM-DD (inklusive)'),
        end_date: z.string().describe('Enddatum YYYY-MM-DD (inklusive)'),
      },
    },
    ({ start_date, end_date }) => fetchPlanned(start_date, end_date),
  )

  server.registerTool(
    'get_upcoming_workouts',
    {
      title: 'Coach-Plan (nächste Tage)',
      annotations: LESEN_EXTERN,
      description: `Die nächsten N Tage geplanter Workouts (heute inklusive). ${PLAN_HINT}`,
      inputSchema: {
        days: z
          .number()
          .int()
          .positive()
          .default(7)
          .describe('Anzahl Tage ab heute (inklusive heute), Default 7'),
      },
    },
    ({ days }) => {
      const start = heuteInBerlin()
      return fetchPlanned(start, addDays(start, days - 1))
    },
  )
}

/**
 * Die Antwort der Garmin-Tools, wenn **kein gültiger Personal API Key** hinterlegt ist
 * (ADR-0004): nie eingerichtet, ein Login von vor dem Umstieg, oder abgelaufen.
 *
 * Adressat ist Claude: was der Athlet tun muss, und wo. Wie bei `nichtVerbunden` kein
 * `isError` — das ist ein Zustand, den Claude weiterreichen soll, kein Fehlschlag.
 *
 * Bewusst **mit** dem Archiv, wenn es etwas hat: Die Bestandsathleten haben Monate an
 * Körperdaten aus der Zeit vor dem Umstieg. Sie Claude vorzuenthalten, bis ein neuer
 * Key da ist, wäre eine Strafe für einen Wechsel, den nicht sie entschieden haben.
 */
function ohneGueltigenKey(
  origin: string,
  ablauf: string | null,
  hatArchiv: boolean,
  was: 'Körperdaten' | 'Aktivitäten' = 'Körperdaten',
): string {
  const link = buildDashboardLinks(origin).einrichtung
  const grund = ablauf
    ? `Der Personal API Key, mit dem der Athlet Garmin verbunden hat, ist am ${ablaufAlsDatum(ablauf)} abgelaufen`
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
 * Die Zeile, die Claude ab 14 Tagen vor Ablauf des Keys mitbekommt — damit es den
 * Athleten darauf anspricht, bevor das Archiv still aufhört zu wachsen.
 */
function ablaufHinweis(origin: string, ablauf: string): string {
  const tage = tageBisAblauf(ablauf)
  return (
    `Hinweis für das Gespräch: Der Garmin Personal API Key des Athleten läuft am `
    + `${ablaufAlsDatum(ablauf)} ab (in ${tage} ${tage === 1 ? 'Tag' : 'Tagen'}). Sprich ihn darauf an: `
    + 'Er legt in Garmin Connect einen neuen Key an und hinterlegt ihn hier: '
    + `${buildDashboardLinks(origin).einrichtung}`
  )
}

/**
 * Die Antwort der Garmin-Tools: Hinweise als eigener Text-Block VOR dem JSON, das JSON
 * selbst bleibt nackt (bei den Körperdaten ein Array, wie die Verfahren es erwarten).
 * `null` heißt: kein JSON-Block.
 */
function antwortMitHinweisen(hinweise: string[], daten: unknown) {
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
    /** Den Fehler-Marker nach der Regel oben setzen oder löschen. */
    async melde(): Promise<void> {
      if (versuche === 0) return
      await (erfolge > 0
        ? meldeErfolg(kv, userId, 'garmin')
        : meldeFehler(kv, userId, 'garmin', garminFehlerMeldung(letzterFehler)))
    },
  }
}

/** Garmin-Kontext: archive-first aus D1 lesen; heute/gestern und Lücken live nachladen + upserten. */
function registerGarmin(server: McpServer, { userId, kv, db, origin }: McpKontext): void {
  const antwort = antwortMitHinweisen

  const fetchRange = async (start: string, end: string) => {
    const archiv = new KoerperdatenArchive(db)
    const zugang = await leseGarminZugang(kv, userId)

    if (!zugang || !istGueltig(zugang)) {
      const archiviert = await archiv.readRange(userId, start, end)
      return antwort(
        [ohneGueltigenKey(origin, zugang?.ablauf ?? null, archiviert.length > 0)],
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

    return antwort(
      [...(ablaufHinweisFaellig(zugang.ablauf) ? [ablaufHinweis(origin, zugang.ablauf)] : []), ...hinweise],
      koerperdaten,
    )
  }

  server.registerTool(
    'get_body_metrics',
    {
      title: 'Körperdaten (Tag)',
      annotations: LESEN_EXTERN,
      description: `Körperdaten für ein explizites Datum (archive-first; heute und gestern immer live). ${BODY_HINT}`,
      inputSchema: { date: z.string().describe('Datum YYYY-MM-DD') },
    },
    ({ date }) => fetchRange(date, date),
  )

  server.registerTool(
    'get_body_metrics_range',
    {
      title: 'Körperdaten (Zeitraum)',
      annotations: LESEN_EXTERN,
      description: `Körperdaten für einen Datumsbereich (archive-first; heute und gestern immer live). ${BODY_HINT}`,
      inputSchema: {
        start_date: z.string().describe('Startdatum YYYY-MM-DD (inklusive)'),
        end_date: z.string().describe('Enddatum YYYY-MM-DD (inklusive)'),
      },
    },
    ({ start_date, end_date }) => fetchRange(start_date, end_date),
  )
}

/**
 * Aktivitäten (Issue #77, ADR-0004): dasselbe Muster wie die Körperdaten — archive-first
 * aus D1, heute/gestern und nie abgefragte Tage live über den Import, der Runden aus dem
 * FIT zieht und Original, Detail und Verläufe in R2 ablegt.
 */
function registerAktivitaeten(server: McpServer, { userId, kv, db, bucket, origin }: McpKontext): void {
  const antwort = antwortMitHinweisen

  /**
   * Die Aktivitäten eines Zeitraums samt Hinweisen — der gemeinsame Lesepfad von
   * `get_activities` und `get_training_load`. Beobachtet die Verbindung wie die
   * Körperdaten (`garminLiveBeobachter`).
   */
  const leseZeitraum = async (start: string, end: string) => {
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
    // Ein Budget für den ganzen Aufruf, nicht je Stück: Sonst lüde ein Quartal in drei
    // Stücken dreimal so viel herunter.
    let budget = IMPORT_JE_ABRUF

    const { aktivitaeten, hinweise, aufgeschoben } = await getAktivitaetenRange({
      store: archiv,
      importiere: (von, bis, tage) => live.versuch(async () => {
        const bilanz = await importiereAktivitaeten({
          quelle: client,
          store: archiv,
          userId,
          start: von,
          end: bis,
          tage,
          hoechstens: budget,
        })
        budget = Math.max(0, budget - bilanz.importiert - bilanz.gescheitert.length)
        return bilanz
      }),
      userId,
      start,
      end,
      heute: heuteInBerlin(),
    })

    await live.melde()

    return {
      hinweise: [...(ablaufHinweisFaellig(zugang.ablauf) ? [ablaufHinweis(origin, zugang.ablauf)] : []), ...hinweise],
      aktivitaeten,
      unvollstaendig: aufgeschoben > 0,
    }
  }

  server.registerTool(
    'get_activities',
    {
      title: 'Aktivitäten (Zeitraum)',
      annotations: LESEN_EXTERN,
      description:
        'Alle absolvierten Aktivitäten eines Datumsbereichs, standardmäßig MIT Runden — '
        + 'das ist der Normalfall für Soll/Ist, Wochen-km und die Bewertung von '
        + 'Schlüsseleinheiten. Verläufe (HF, Pace, Höhe über die Zeit) liefert bei Bedarf '
        + `get_activity. ${AKTIVITAET_HINT}`,
      inputSchema: {
        start_date: z.string().describe('Startdatum YYYY-MM-DD (inklusive)'),
        end_date: z.string().describe('Enddatum YYYY-MM-DD (inklusive)'),
      },
    },
    async ({ start_date, end_date }) => {
      const { hinweise, aktivitaeten } = await leseZeitraum(start_date, end_date)
      return antwort(hinweise, aktivitaeten)
    },
  )

  server.registerTool(
    'get_activity',
    {
      title: 'Aktivität',
      // Liest nur das Archiv (D1 + R2): Die Id kennt Claude aus get_activities, und
      // dabei ist die Aktivität schon importiert worden.
      annotations: LESEN_INTERN,
      description:
        'Eine einzelne Aktivität (Id aus get_activities), auf Wunsch mit VERLÄUFEN: HF, '
        + 'Pace, Höhe, Kadenz, Leistung und Distanz über die Zeit, spaltenweise und auf '
        + '`resolution` Punkte ausgedünnt (gemittelt). Für den genauen Blick auf eine '
        + 'Schlüsseleinheit: HF-Drift, Pace-Einbruch, Anstiege. '
        + `${AKTIVITAET_HINT}`,
      inputSchema: {
        id: z.number().int().describe('Die Id der Aktivität aus get_activities'),
        streams: z.boolean().default(false).describe('Verläufe mitliefern (Default: nein)'),
        resolution: z
          .number()
          .int()
          .min(10)
          .max(5000)
          .default(500)
          .describe('Höchstens so viele Punkte je Verlauf (Default 500)'),
      },
    },
    async ({ id, streams, resolution }) => {
      const archiv = new AktivitaetArchive(db, bucket)
      const aktivitaet = await archiv.read(userId, id)
      if (!aktivitaet) {
        return text(
          `Eine Aktivität mit der Id ${id} liegt nicht im Archiv. Die Ids liefert `
          + 'get_activities für den Zeitraum, in dem die Aktivität stattfand — der Abruf '
          + 'holt sie dabei auch von Garmin.',
        )
      }
      if (!streams) return text(JSON.stringify(aktivitaet, null, 2))

      const verlaeufe = aktivitaet.has_streams ? await archiv.leseVerlaeufe(userId, id) : null
      return antwort(
        verlaeufe ? [] : ['Zu dieser Aktivität gibt es keine Verläufe (die Uhr hat keine aufgezeichnet).'],
        { ...aktivitaet, streams: verlaeufe ? verlaufAusduennen(verlaeufe, resolution) : null },
      )
    },
  )

  server.registerTool(
    'get_training_load',
    {
      title: 'Umfang und Intensität',
      annotations: LESEN_EXTERN,
      description:
        'Umfang je ISO-Woche (Wochen-Key YYYY-Www wie im Trainingsbuch) und Sportart: '
        + 'Anzahl, km, Zeit, Höhenmeter und die Zeit in HF-Zonen 1–5, wie Garmin sie je '
        + 'Aktivität rechnet. Sonst wird nichts berechnet — keine Belastungsmodelle; die '
        + 'Deutung bleibt beim Gespräch. Für Trends über Wochen und Monate. '
        + 'Grundlage sind dieselben Aktivitäten wie bei get_activities.',
      inputSchema: {
        start_date: z.string().describe('Startdatum YYYY-MM-DD (inklusive)'),
        end_date: z.string().describe('Enddatum YYYY-MM-DD (inklusive)'),
      },
    },
    async ({ start_date, end_date }) => {
      const { hinweise, aktivitaeten, unvollstaendig } = await leseZeitraum(start_date, end_date)
      // Summen sehen vollständig aus, auch wenn sie es nicht sind — deshalb hier ein
      // Satz mehr als bei get_activities, wo eine fehlende Einheit auffällt.
      return antwort(
        unvollstaendig
          ? ['Die Summen unten sind zu niedrig: Noch nicht alle Aktivitäten des Zeitraums sind geholt. Denselben Zeitraum noch einmal abrufen, bis dieser Hinweis verschwindet.', ...hinweise]
          : hinweise,
        trainingsUmfang(aktivitaeten),
      )
    },
  )
}

/** Steuerungs-Kontext: eigenes Write-Modell in D1 (Steuerungsplan + Wochen). */
function registerSteuerung(server: McpServer, { userId, db }: McpKontext): void {
  const store = new SteuerungStore(db)
  const ok = text('ok')

  server.registerTool(
    'get_training_profile',
    {
      title: 'Grundlagen lesen',
      annotations: LESEN_INTERN,
      description: `Liefert die Grundlagen als rohes Markdown (leer, wenn noch keine gesetzt). ${STEUERUNG_HINT}`,
      inputSchema: {},
    },
    async () => text(await store.getPlan(userId)),
  )

  server.registerTool(
    'set_training_profile',
    {
      title: 'Grundlagen schreiben',
      annotations: SCHREIBEN,
      description: `Überschreibt die GESAMTEN Grundlagen mit dem übergebenen Markdown. ${STEUERUNG_HINT}`,
      inputSchema: {
        content: z.string().describe('Die vollständigen Grundlagen als Markdown'),
      },
    },
    async ({ content }) => {
      await store.setPlan(userId, content)
      return ok
    },
  )

  server.registerTool(
    'list_weeks',
    {
      title: 'Wochen auflisten',
      annotations: LESEN_INTERN,
      description: `Listet die vorhandenen Wochen-Keys (kw, aufsteigend; leer bei keinem Eintrag). ${STEUERUNG_HINT}`,
      inputSchema: {},
    },
    async () => text(JSON.stringify(await store.listWochen(userId))),
  )

  server.registerTool(
    'get_week',
    {
      title: 'Woche lesen',
      annotations: LESEN_INTERN,
      description: `Liefert eine Woche als rohes Markdown (leer, wenn die kw nicht existiert). ${STEUERUNG_HINT}`,
      inputSchema: { kw: KW_SCHEMA },
    },
    async ({ kw }) => text(await store.getWoche(userId, kw)),
  )

  server.registerTool(
    'set_week',
    {
      title: 'Woche schreiben',
      annotations: SCHREIBEN,
      description: `Überschreibt eine spezifische Woche komplett mit dem übergebenen Markdown (legt sie an, falls neu). ${STEUERUNG_HINT}`,
      inputSchema: {
        kw: KW_SCHEMA,
        content: z.string().describe('Der vollständige Wocheneintrag als Markdown'),
      },
    },
    async ({ kw, content }) => {
      await store.setWoche(userId, kw, content)
      return ok
    },
  )
}

/**
 * Browser-Links: seit ADR-0007 statische Pfade unter der Origin des Requests.
 *
 * Vorher wurde hier das View-Secret des Athleten rückwärts aus dem KV gesucht — der
 * Link war die Anmeldung, also war er pro Athlet ein anderer. Jetzt gibt es nur noch
 * eine Fläche unter festen Pfaden; wer dort was sieht, entscheidet die Session im
 * Browser. Damit fällt auch der Fall „für diesen Nutzer ist keine Fläche eingerichtet"
 * weg: Es gibt für jeden Athleten eine.
 *
 * Die Antwort trägt **benannte Felder** statt einer Prosa-Liste (Issue #58): Es sind
 * fünf Links, und die Verfahrenstexte schicken den Athleten mal in die Einstellungen,
 * mal auf die Steuerung. Über einen Feldnamen greift ein Verfahren genau den, den es
 * meint; aus einer Aufzählung müsste das Modell ihn raten.
 *
 * Seit Issue #60 stehen `start` und `dashboard` getrennt nebeneinander. Das ist kein
 * kosmetischer Zusatz: Wer im Chat „schau mal in den Browser" sagt, meint fast nie die
 * Charts, sondern den Ort, an dem der Athlet weiterkommt — und `/` ist genau das.
 */
function registerDashboard(server: McpServer, { origin }: McpKontext): void {
  server.registerTool(
    'get_web_links',
    {
      title: 'Links zur Weboberfläche',
      annotations: LESEN_INTERN,
      description:
        'Liefert die Links zur Weboberfläche des Athleten als JSON-Objekt mit benannten '
        + 'Feldern: `start` (die Startseite — der allgemeine Einstieg, wenn kein '
        + 'bestimmter Inhalt gemeint ist), `dashboard` (die Körperdaten-Verläufe), '
        + '`steuerung` (das Trainingsbuch: Grundlagen + Wochen), '
        + '`tagVorlage` (Tages-Detail; `YYYY-MM-DD` durch das Datum ersetzen) und '
        + `\`einrichtung\` (Einstellungen: Profil + Verbindungen). ${DASHBOARD_HINT}`,
      inputSchema: {},
    },
    () => text(JSON.stringify(buildDashboardLinks(origin), null, 2)),
  )
}

/**
 * Die Verfahren: die Arbeitsweise selbst, als Tool-Antwort statt als hochgeladener
 * Skill (ADR-0008).
 *
 * Die `description` ist hier der tragende Teil. Ein Spike hat gezeigt, dass claude.ai
 * die Server-`instructions` des MCP-Protokolls dem Modell **nicht** vorlegt — es gibt
 * also keine Always-on-Ebene, und die Beschreibung ist das Einzige, woran das Modell
 * erkennt, wann es zugreift. Sie übernimmt deshalb die Auslöser, die vorher in der
 * Frontmatter der beiden Skills standen, inklusive der Trennung „Was steht heute an?"
 * gegen „Bin ich auf Kurs für mein Ziel?".
 *
 * Der Text selbst liegt als Markdown unter `src/steuerung/verfahren/` — diffbar und
 * reviewbar statt als String im Code — und wird beim Build hereingezogen.
 */
const VERFAHREN_WOCHE_BESCHREIBUNG =
  'Taktische Wochen- und Tagessteuerung fürs Lauftraining dieses Athleten Richtung '
  + 'Zielrennen. Rufe dieses Tool auf und folge dem zurückgegebenen Verfahren, wann '
  + 'immer der Athlet nach seinem aktuellen Training fragt – z. B. "Was steht '
  + 'heute/diese Woche an?", "Wie war mein letzter Lauf?", "Soll ich das geplante '
  + 'Workout so machen?", "Passt die Einheit für mich?", nach einer Auswertung der '
  + 'letzten Tage, nach einem Soll/Ist-Vergleich (geplant vs. gelaufen), oder nach '
  + 'Vorschlägen fürs Kraft-/Stabitraining. Auch für das wöchentliche '
  + 'Sonntagabend-Ritual (Rückblick + Entwurf der kommenden Woche). Auch aufrufen, '
  + 'wenn der Athlet nur beiläufig über seine Woche, eine konkrete Einheit oder seine '
  + 'aktuelle Belastung spricht. Für die langfristige Periodisierung Richtung '
  + 'Zielrennen stattdessen get_playbook_season aufrufen.'

const VERFAHREN_MAKRO_BESCHREIBUNG =
  'Strategische Langzeit-Periodisierung fürs Lauftraining dieses Athleten Richtung '
  + 'Zielrennen. Rufe dieses Tool auf und folge dem zurückgegebenen Verfahren, wenn '
  + 'der Athlet aufs große Bild schaut – z. B. "Bin ich auf Kurs für mein Ziel?", '
  + '"Wie sollte mein Block bis zum Rennen aussehen?", "Was muss nach dem '
  + 'Zwischenrennen passieren?", Fragen zur Periodisierung, zu Trainingsphasen, zum '
  + 'Formtrend über Wochen/Monate, oder zur Frage, wie sich ein Coach-/Team-Plan zum '
  + 'eigenen Renn-Ziel verhält. Auch aufrufen bei einem monatlichen/periodischen '
  + 'Strategie-Check oder beim Nachdenken über den Gesamtbogen der Saison. Für die '
  + 'konkrete laufende Woche und Tagessteuerung stattdessen get_playbook_week '
  + 'aufrufen.'

/**
 * Das Onboarding (Issue #50) ist der einzige Verfahrenstext mit einem *engen* Auslöser:
 * Woche und Makro zielen auf ganze Themenfelder, dieses hier auf **einen Satz** — den
 * `STARTSATZ`, dessen Docblock die Begründung trägt. Deshalb steht hier
 * ausdrücklich auch, wann **nicht**.
 *
 * Der Planzustand taucht in der Beschreibung bewusst *nicht* als Auslöser auf: Beim
 * Auswählen eines Tools kennt das Modell ihn noch gar nicht, ein „wenn der Plan leer
 * ist" wäre also unprüfbar und übrig bliebe „bei Trainingsfragen" — genau die
 * Konkurrenz zum Wochenverfahren, die wir nicht wollen. Der zustandsabhängige Weg
 * läuft andersherum: Woche und Makro lesen den Plan und verweisen hierher.
 */
const VERFAHREN_ONBOARDING_BESCHREIBUNG =
  'Die einmalige Ersteinrichtung des Trainingsbuchs dieses Athleten: Interview zu '
  + 'Zielrennen und Form, Anlegen der Grundlagen, Erklärung von Trainingsbuch und '
  + 'Dashboard. Rufe dieses Tool auf und folge dem zurückgegebenen Verfahren, wenn der '
  + `Athlet den Startsatz aus seiner Einrichtung schickt – „${STARTSATZ}" `
  + '– oder gleichbedeutend darum bittet, ihn einzurichten bzw. sein Trainingsbuch '
  + 'anzulegen. Nicht aufrufen bei einer bloßen Begrüßung, bei allgemeinen '
  + 'Fragen zu diesem Connector und nicht bei gewöhnlichen Trainingsfragen – dafür sind '
  + 'get_playbook_week und get_playbook_season da; hat der Athlet noch kein '
  + 'Trainingsbuch, schicken die beiden von sich aus hierher.'

function registerVerfahren(server: McpServer): void {
  server.registerTool(
    'get_playbook_week',
    { title: 'Arbeitsweise: Woche', annotations: LESEN_INTERN, description: VERFAHREN_WOCHE_BESCHREIBUNG, inputSchema: {} },
    () => text(verfahrenWoche),
  )

  server.registerTool(
    'get_playbook_season',
    { title: 'Arbeitsweise: Saison', annotations: LESEN_INTERN, description: VERFAHREN_MAKRO_BESCHREIBUNG, inputSchema: {} },
    () => text(verfahrenMakro),
  )

  server.registerTool(
    'get_playbook_onboarding',
    { title: 'Arbeitsweise: Einstieg', annotations: LESEN_INTERN, description: VERFAHREN_ONBOARDING_BESCHREIBUNG, inputSchema: {} },
    () => text(verfahrenOnboarding),
  )
}

/**
 * Der fertig registrierte MCP-Server für genau einen Request eines Athleten.
 *
 * Ohne `instructions`: Das Feld gibt es im Protokoll, aber claude.ai legt es dem
 * Modell nicht vor (im Spike zu ADR-0008 zweimal belegt). Es hier zu füllen sähe nach
 * einer Wirkung aus, die es nicht hat.
 */
export function buildMcpServer(kontext: McpKontext): McpServer {
  // Der `name` ist kein Repo-Name, sondern das, was Claude in seiner Connector-Liste
  // zeigt (Issue #59) — also der Produktname und nicht `athlete-mcp`.
  const server = new McpServer(
    { name: PRODUKTNAME, version: '1.0.0' },
    { capabilities: { tools: {} } },
  )

  registerFinalSurge(server, kontext)
  registerGarmin(server, kontext)
  registerAktivitaeten(server, kontext)
  registerSteuerung(server, kontext)
  registerDashboard(server, kontext)
  registerVerfahren(server)

  return server
}
