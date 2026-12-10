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
 * Garmin-Client mit seinem Token-Tausch —, entsteht erst im Tool-Aufruf. So kosten
 * `initialize` und `tools/list` keinen einzigen KV-Zugriff.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { buildDashboardLinks } from '@shared/dashboardLink'
import { AktivitaetArchive } from '@shared/garmin/aktivitaetArchive'
import { addDays } from '@shared/garmin/koerperdatenNachlauf'
import { trainingsUmfang } from '@shared/garmin/trainingsUmfang'
import { HOECHSTSPANNE_TAGE } from '@shared/garmin/zeitraumGrenze'
import { verlaufAusduennen } from '@shared/garmin/verlaufAusduennen'
import { PRODUKTNAME } from '@shared/produkt'
import { ARTEN, beschreibeArten, STATUS, URHEBER } from '@shared/steuerung/arten'
import { STARTSATZ } from '@shared/steuerung/startsatz'
import { TOOL_SCHREIBEN, TOOL_SUCHEN, Trainingsbuch } from '@shared/steuerung/trainingsbuch'
import { leseWoche, listeWochen, wocheAlsMarkdown } from '@shared/steuerung/woche'
// Die Verfahrenstexte als Rohtext ins Bundle (ADR-0008). Nitro löst `.md`-Importe von
// sich aus zu einem String auf; für Vitest tut das der Plugin in web/vitest.config.ts.
import verfahrenMakro from '@shared/steuerung/verfahren/makroperiodisierung.md'
import verfahrenOnboarding from '@shared/steuerung/verfahren/onboarding.md'
import verfahrenTrainingsbuch from '@shared/steuerung/verfahren/trainingsbuch.md'
import umzugsanleitung from '@shared/steuerung/verfahren/umzug.md'
import verfahrenWoche from '@shared/steuerung/verfahren/wochensteuerung.md'
import { DATENQUELLE_NAMEN } from '@shared/verbindungen'
import type { Datenquelle } from '@shared/verbindungen'
import { heuteInBerlin } from '@shared/zeitzone'

import { coachPlanZeitraum } from './coachPlan'
import { antwortMitHinweisen, garminAktivitaetenZeitraum, garminKoerperdatenAntwort, verfahrenVorspann } from './garminToolAntwort'
import { wochenQuellen } from './wochenQuellen'
import { DATUM_SCHEMA, imZeitraum } from './zeitraumEingabe'

/**
 * Annotations je Tool-Art (Issue #75). Ohne sie behandelt claude.ai jedes Tool als
 * potenziell schreibend und destruktiv und fragt bei jedem Aufruf nach Freigabe.
 * `openWorldHint` trennt Tools, die extern nachholen (Final Surge, Garmin), von
 * reinen Lesezugriffen auf den eigenen Store.
 */
const LESEN_EXTERN: ToolAnnotations = { readOnlyHint: true, openWorldHint: true }
const LESEN_INTERN: ToolAnnotations = { readOnlyHint: true, openWorldHint: false }
/**
 * Die beiden alten Schreib-Tools als Hinweis-Stummel (Issue #97): Sie schreiben nichts,
 * also lesen sie im Sinne der Annotations nur — und claude.ai fragt nicht nach Freigabe,
 * bevor der Athlet den Hinweis zum Neuverbinden sieht.
 */
const STUMMEL: ToolAnnotations = { readOnlyHint: true, openWorldHint: false }
// Einträge schreiben (Issue #89): nicht idempotent — derselbe Aufruf zweimal legt eine
// zweite Fassung an (oder scheitert am Duplikat-Schutz). Destruktiv ist es nicht: Jede
// Änderung ist eine neue Fassung, nichts wird überschrieben oder gelöscht.
const EINTRAEGE_SCHREIBEN: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
}

/** Die Namen der Tools des Trainingsbuchs; sie stehen in `@shared/steuerung/trainingsbuch`. */
export { TOOL_SCHREIBEN as TOOL_TRAININGSBUCH_SCHREIBEN, TOOL_SUCHEN as TOOL_TRAININGSBUCH_SUCHEN }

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
  /**
   * Die Uhr für Fassungen und deren Datum. Standard: echte Zeit; Tests setzen ein festes
   * „jetzt", damit `stand:` vorhersagbar ist.
   */
  jetzt?: () => Date
  /**
   * Wie lange `get_week` auf Garmin und Final Surge wartet. Standard: die Werte aus
   * `wochenQuellen`; Tests setzen kurze, um einen Timeout ohne Warten zu prüfen.
   */
  zeitlimits?: { garminMs?: number, finalSurgeMs?: number }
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
  'Das Trainingsbuch des Athleten, das du im Gespräch mit ihm führst. Das ist NICHT der '
  + 'Coach-Plan aus Final Surge (get_planned_workouts) und NICHT die Körperdaten aus '
  + 'Garmin, sondern das eigene fortgeschriebene Trainingstagebuch: die Grundlagen (was '
  + 'länger gilt) plus die Wochen. Sprich gegenüber dem Athleten von „Trainingsbuch" und '
  + '„Grundlagen"; „Steuerung" ist ein Wort aus dem Repo.'

const DASHBOARD_HINT =
  'Die Browser-Fläche des Athleten: die Startseite (aktueller Stand der Körperdaten), ' +
  'die Körperdaten-Verläufe (Charts, Körperdaten-Index, Wochen-Sicht, Tages-Detail), ' +
  'das Trainingsbuch zum Lesen (geschrieben wird es nur hier im Chat) und die Einstellungen, in denen der Athlet ' +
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

/**
 * Wo der Athlet seinen Connector in Claude neu verbindet. Die Einstellungen von
 * claude.ai, nicht die eigenen unter `/einstellungen`: Dort lässt sich die Werkzeugliste
 * nicht auffrischen.
 */
const CLAUDE_CONNECTOR_EINSTELLUNGEN = 'https://claude.ai/settings/connectors'

/**
 * Die Antwort der alten Schreib-Tools `set_training_profile` und `set_week` (Issue #97,
 * Spec #94). Seit dem Trainingsbuch aus Einträgen (ADR-0010) schreibt nur noch
 * `save_training_entries`. Ein Athlet, dessen Claude die Werkzeugliste noch von vorher
 * kennt, sieht das neue Tool womöglich nicht (ohne `tools/list_changed`, siehe
 * CONTEXT-MAP.md) und landet hier.
 *
 * **Kein `isError`**, aus demselben Grund wie bei `nichtVerbunden`: Eine veraltete
 * Werkzeugliste ist ein Zustand, und Claude soll den einen Satz weiterreichen, der hilft.
 * Die Stummel bleiben etwa vier Wochen nach dem prod-Release stehen und fallen dann weg.
 */
function connectorNeuVerbinden() {
  return text(
    'Hier wurde nichts gespeichert: Das Trainingsbuch speichert inzwischen anders, und '
    + 'dieser Chat kennt noch die alte Werkzeugliste des Connectors. Der Athlet muss den '
    + `Connector einmal neu verbinden (in Claude unter Einstellungen → Connectors: `
    + `${CLAUDE_CONNECTOR_EINSTELLUNGEN}) und dann einen neuen Chat beginnen. Sag ihm das `
    + 'in einem Satz und biete an, die Änderung danach einzutragen. Seine Daten bleiben '
    + 'erhalten.',
  )
}

const STUMMEL_BESCHREIBUNG =
  `Entfallen, nicht aufrufen: Geschrieben wird mit ${TOOL_SCHREIBEN}. Speichert nichts und `
  + 'antwortet nur mit der Bitte, den Connector neu zu verbinden.'

const KW_SCHEMA = z
  .string()
  .regex(/^\d{4}-W\d{2}$/, 'kw im ISO-Format YYYY-Www, z. B. 2026-W25')
  .describe('Kalenderwoche im ISO-Format YYYY-Www (z. B. 2026-W25)')

/** Final-Surge-Kontext: per-user Zugangsdaten + gecachte Session aus dem KV. */
function registerFinalSurge(server: McpServer, kontext: McpKontext): void {
  const fetchPlanned = async (start: string, end: string) => {
    const workouts = await coachPlanZeitraum(kontext, start, end)
    if (workouts === null) return nichtVerbunden('finalsurge', kontext.origin)
    return text(JSON.stringify(workouts, null, 2))
  }

  server.registerTool(
    'get_planned_workouts',
    {
      title: 'Coach-Plan (Zeitraum)',
      annotations: LESEN_EXTERN,
      description: `Geplante Workouts für einen expliziten Datumsbereich. ${PLAN_HINT}`,
      inputSchema: {
        start_date: DATUM_SCHEMA.describe('Startdatum YYYY-MM-DD (inklusive)'),
        end_date: DATUM_SCHEMA.describe('Enddatum YYYY-MM-DD (inklusive)'),
      },
    },
    ({ start_date, end_date }) =>
      imZeitraum(start_date, end_date, Number.POSITIVE_INFINITY, fetchPlanned),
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
 * Garmin-Kontext: archive-first aus D1 lesen; heute/gestern und Lücken live nachladen
 * und upserten. Was dabei passiert, steht in `garminToolAntwort`.
 */
function registerGarmin(server: McpServer, kontext: McpKontext): void {
  const fetchRange = (start: string, end: string) => garminKoerperdatenAntwort(kontext, start, end)

  server.registerTool(
    'get_body_metrics',
    {
      title: 'Körperdaten (Tag)',
      annotations: LESEN_EXTERN,
      description: `Körperdaten für ein explizites Datum (archive-first; heute und gestern immer live). ${BODY_HINT}`,
      inputSchema: { date: DATUM_SCHEMA.describe('Datum YYYY-MM-DD') },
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
        start_date: DATUM_SCHEMA.describe('Startdatum YYYY-MM-DD (inklusive)'),
        end_date: DATUM_SCHEMA.describe('Enddatum YYYY-MM-DD (inklusive)'),
      },
    },
    ({ start_date, end_date }) =>
      imZeitraum(start_date, end_date, HOECHSTSPANNE_TAGE.koerperdaten, fetchRange),
  )
}

/**
 * Aktivitäten (Issue #77, ADR-0004): dasselbe Muster wie die Körperdaten — archive-first
 * aus D1, heute/gestern und nie abgefragte Tage live über den Import, der Runden aus dem
 * FIT zieht und Original, Detail und Verläufe in R2 ablegt. Was dabei passiert, steht in
 * `garminToolAntwort`.
 */
function registerAktivitaeten(server: McpServer, kontext: McpKontext): void {
  const { userId, db, bucket } = kontext
  const antwort = antwortMitHinweisen
  const leseZeitraum = (start: string, end: string) => garminAktivitaetenZeitraum(kontext, start, end)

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
        start_date: DATUM_SCHEMA.describe('Startdatum YYYY-MM-DD (inklusive)'),
        end_date: DATUM_SCHEMA.describe('Enddatum YYYY-MM-DD (inklusive)'),
      },
    },
    ({ start_date, end_date }) =>
      imZeitraum(start_date, end_date, HOECHSTSPANNE_TAGE.aktivitaeten, async (start, end) => {
        const { hinweise, aktivitaeten } = await leseZeitraum(start, end)
        return antwort(hinweise, aktivitaeten)
      }),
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
        start_date: DATUM_SCHEMA.describe('Startdatum YYYY-MM-DD (inklusive)'),
        end_date: DATUM_SCHEMA.describe('Enddatum YYYY-MM-DD (inklusive)'),
      },
    },
    ({ start_date, end_date }) => imZeitraum(start_date, end_date, HOECHSTSPANNE_TAGE.umfang, async (start, end) => {
      const { hinweise, aktivitaeten, unvollstaendig } = await leseZeitraum(start, end)
      // Summen sehen vollständig aus, auch wenn sie es nicht sind — deshalb hier ein
      // Satz mehr als bei get_activities, wo eine fehlende Einheit auffällt.
      return antwort(
        unvollstaendig
          ? ['Die Summen unten sind zu niedrig: Noch nicht alle Aktivitäten des Zeitraums sind geholt. Denselben Zeitraum noch einmal abrufen, bis dieser Hinweis verschwindet.', ...hinweise]
          : hinweise,
        trainingsUmfang(aktivitaeten),
      )
    }),
  )
}

/** Steuerungs-Kontext: eigenes Write-Modell in D1 (Steuerungsplan + Wochen). */
function registerSteuerung(server: McpServer, kontext: McpKontext): void {
  const { userId, db } = kontext

  // Liefert denselben Anhang wie die Verfahren (Spec #94): im Umzug die Anleitung samt
  // alten Grundlagen, danach die geltenden Einträge. Leer, wenn das Buch leer ist — das
  // „leer heißt Einstieg“ der Verfahrenstexte. Mit `legacy: true` die alten Grundlagen,
  // auch nach dem Umzug (#95); ein eigenes Tool dafür gibt es nicht.
  server.registerTool(
    'get_training_profile',
    {
      title: 'Grundlagen lesen',
      annotations: LESEN_INTERN,
      description:
        'Liefert die Grundlagen des Athleten neu: dasselbe, was get_playbook_week und '
        + 'get_playbook_season schon anhängen (Zu klären, die geltenden Einträge ohne Woche, '
        + 'die Titel der Sperren; solange die Grundlagen noch im alten Format stehen, die '
        + 'Anleitung zum Umzug). Nur aufrufen, wenn sich mitten im Gespräch etwas geändert '
        + 'hat; zu Gesprächsbeginn reicht das Verfahren. Mit `legacy: true` kommen die alten '
        + 'Grundlagen als Markdown, auch nach dem Umzug. Leer, wenn das Trainingsbuch noch '
        + `keine Grundlagen hat. ${STEUERUNG_HINT}`,
      inputSchema: {
        legacy: z.boolean().default(false).describe('Die alten Grundlagen im früheren Format liefern (Default: nein)'),
      },
    },
    async ({ legacy }) => {
      const buch = new Trainingsbuch(db, userId, kontext.jetzt)
      if (legacy) {
        return text(await buch.legacyGrundlagen() || 'Dieser Athlet hat keine Grundlagen im alten Format.')
      }
      const anhang = await buch.verfahrensAnhang(umzugsanleitung)
      if (anhang) return text(anhang)
      return text((await buch.hatGrundlagen())
        ? `Das Trainingsbuch hat gerade keine geltenden Grundlagen. Erledigtes und Verworfenes findet ${TOOL_SUCHEN}.`
        : '')
    },
  )

  server.registerTool(
    'set_training_profile',
    {
      title: 'Grundlagen schreiben (entfallen)',
      annotations: STUMMEL,
      description: STUMMEL_BESCHREIBUNG,
      inputSchema: {
        content: z.string().optional().describe('Wird nicht mehr gespeichert'),
      },
    },
    () => connectorNeuVerbinden(),
  )

  // Seit #91 kennen beide Tools alte und neue Wochen. Die Zusammensetzung steht in
  // `@shared/steuerung/woche` und ist dieselbe, die das Web zeigt (#92).
  server.registerTool(
    'list_weeks',
    {
      title: 'Wochen auflisten',
      annotations: LESEN_INTERN,
      description:
        'Listet die Wochen des Trainingsbuchs als JSON-Array von Wochen-Keys (kw, YYYY-Www, '
        + 'aufsteigend; leer, wenn es keine gibt): Wochen im alten Format und Wochen mit '
        + 'Einträgen, jede einmal. Lesen mit get_week.',
      inputSchema: {},
    },
    async () => text(JSON.stringify(await listeWochen(db, userId))),
  )

  server.registerTool(
    'get_week',
    {
      title: 'Woche lesen',
      annotations: LESEN_EXTERN,
      description:
        'Liefert eine Woche des Trainingsbuchs in einem Aufruf: Wochenkopf (sein Status ist '
        + 'der Status der Woche), Rückblick und je Datum den Coach-Plan aus Final Surge, die '
        + 'Körperdaten kompakt (Ruhepuls, HRV, Schlaf, Stress, Body Battery), den Tag (das '
        + 'vereinbarte Soll; fehlt er, ist der Coach-Plan das Soll) und die Aktivitäten aus '
        + 'Garmin mit ihrer aktivitaet_id, unter jeder Aktivität ihre Meldungen und ihre '
        + 'Bewertung. Dazu die Summe der Woche (Aktivitäten, km, Zeit), die übrigen Einträge '
        + 'der Woche und alle noch aktiven offenen Punkte früherer Wochen mit ihrer '
        + 'Herkunftswoche. Ein Tag mit Schlüsseleinheit ohne Bewertung ist als „noch nicht '
        + 'besprochen“ markiert. Aktivitäten kommen archive-first, heute und gestern immer '
        + 'live; get_activities ist für die Woche nicht nötig. '
        + `Einträge stehen im Format von ${TOOL_SCHREIBEN}, Verworfenes findet ${TOOL_SUCHEN}. `
        + 'Eine Woche im alten Format kommt als ihr Markdown, unverändert, darunter das Ist und '
        + 'neue Einträge. Leer, wenn es zu der Woche nichts gibt. Mit `runden: true` kommen die '
        + 'Runden je Aktivität mit, mit `fassungen: true` die früheren Fassungen je Eintrag samt '
        + `Warum (z. B. was vor einer Einheit vereinbart war). ${BUCH_BEGRIFFE}`,
      inputSchema: {
        kw: KW_SCHEMA,
        runden: z.boolean().default(false).describe('Runden je Aktivität mitliefern (Default: nein)'),
        fassungen: z.boolean().default(false).describe('Frühere Fassungen je Eintrag mitliefern (Default: nein)'),
      },
    },
    async ({ kw, runden, fassungen }) =>
      text(wocheAlsMarkdown(await leseWoche(db, userId, kw, { quellen: wochenQuellen(kontext, kontext.zeitlimits), fassungen }), { runden })),
  )

  server.registerTool(
    'set_week',
    {
      title: 'Woche schreiben (entfallen)',
      annotations: STUMMEL,
      description: STUMMEL_BESCHREIBUNG,
      inputSchema: {
        kw: z.string().optional().describe('Wird nicht mehr gespeichert'),
        content: z.string().optional().describe('Wird nicht mehr gespeichert'),
      },
    },
    () => connectorNeuVerbinden(),
  )

  registerTrainingsbuch(server, kontext)
}

/**
 * Ein Feld eines Eintrags im Eingabeschema. Die Wertelisten (`enum`) und Muster stehen
 * nur als Metadaten im JSON-Schema, für Claude sichtbar, werden aber **nicht** von Zod
 * erzwungen: Sonst lehnte das SDK den ganzen Aufruf mit einer eigenen Meldung ab, bevor
 * die Art-Registry alle Verstöße mit Eintrag, Feld und Prüfung nennen kann.
 */
function eintragsFeld<T extends z.ZodType>(typ: T, beschreibung: string) {
  return typ.nullable().optional().meta({ description: beschreibung })
}

/**
 * Das Eingabeschema eines Eintrags. Feldnamen deutsch wie im Glossar und in der Kopfzeile
 * des Lieferformats. Unbekannte Felder lässt das Schema durch, damit die Prüfung sie als
 * `feld.unbekannt` meldet, statt sie still zu verwerfen.
 */
const EINTRAG_SCHEMA = z.looseObject({
  id: z.string().optional().meta({ description: 'Nur bei einer Änderung: die ID des Eintrags (z. B. e57). Ohne id wird ein Eintrag angelegt.' }),
  art: z.string().meta({ enum: [...ARTEN] }).optional().meta({ description: 'Was der Eintrag ist. Beim Anlegen Pflicht, danach unveränderlich.' }),
  titel: eintragsFeld(z.string(), 'Eine Zeile, für sich verständlich. Beim Anlegen Pflicht.'),
  text: eintragsFeld(z.string(), 'Der Inhalt als Markdown.'),
  status: eintragsFeld(z.string().meta({ enum: [...STATUS] }), 'Beim Anlegen Pflicht. vorgeschlagen = von dir angeregt, noch nicht angenommen.'),
  urheber: eintragsFeld(z.string().meta({ enum: [...URHEBER] }), 'Wessen Aussage oder Vorgabe. Beim Anlegen Pflicht.'),
  woche: eintragsFeld(z.string().meta({ pattern: '^\\d{4}-W\\d{2}$' }), 'Kalenderwoche YYYY-Www. Ohne Woche gehört der Eintrag zu den Grundlagen. Bei Tag und Meldung setzt der Server sie aus dem Datum.'),
  datum: eintragsFeld(z.string(), 'Datum YYYY-MM-DD; bei Meldungen der Zeitpunkt YYYY-MM-DDTHH:MM (Ortszeit).'),
  aktivitaet_id: eintragsFeld(z.number().int(), 'Die Id einer Aktivität aus get_activities.'),
  block: eintragsFeld(z.string(), 'ID des Blocks, für den der Eintrag gilt. Ohne Block gilt er dauerhaft.'),
  von_kw: eintragsFeld(z.string(), 'Erste Kalenderwoche eines Blocks, YYYY-Www.'),
  bis_kw: eintragsFeld(z.string(), 'Letzte Kalenderwoche eines Blocks, YYYY-Www.'),
  zielrennen: eintragsFeld(z.string(), 'ID des Rennens, auf das ein Block zielt.'),
  schluessel: eintragsFeld(z.boolean(), 'Der Tag trägt eine Schlüsseleinheit.'),
  sperre: eintragsFeld(z.boolean(), 'Sperrt einen verworfenen Eintrag als Fehler, den du nicht wiederholst. Höchstens zehn.'),
  warum: z.string().optional().meta({ description: 'Ab der zweiten Fassung Pflicht: was sich ändert und weshalb, kurz.' }),
})

const BUCH_BEGRIFFE =
  'Eintrag, Art, Fassung, Status und Sperre sind Begriffe des Modells: Gegenüber dem '
  + 'Athleten verwendest du sie nicht, er spricht von seinem Trainingsbuch, seinen '
  + 'Grundlagen und seinen Wochen. Bestätige ihm eine Änderung in einem kurzen Satz in '
  + 'seinen Worten (was jetzt gilt). IDs, Fassungen und das Warum erwähnst du nur, wenn '
  + 'er danach fragt.'

/**
 * Das Trainingsbuch aus Einträgen mit Fassungen (ADR-0010, Issue #89): ein Schreib-Tool
 * für Listen und eine Suche. Was für welche Art gilt, steht in der Art-Registry
 * (ADR-0015); Schema-Enum und der Teil der Beschreibung, der Felder je Art nennt, lesen
 * daraus.
 */
function registerTrainingsbuch(server: McpServer, { userId, db, bucket, jetzt }: McpKontext): void {
  // Das Archiv der Aktivitäten liefert das Datum einer Bewertung (ADR-0013).
  const aktivitaetDatum = async (id: number) => (await new AktivitaetArchive(db, bucket).read(userId, id))?.date ?? null
  const buch = () => new Trainingsbuch(db, userId, jetzt, aktivitaetDatum)

  server.registerTool(
    TOOL_SCHREIBEN,
    {
      title: 'Trainingsbuch schreiben',
      annotations: EINTRAEGE_SCHREIBEN,
      description:
        'Schreibt Einträge ins Trainingsbuch des Athleten: eine Liste, atomar — gespeichert '
        + 'werden alle oder keiner. Ohne `id` wird ein Eintrag angelegt (Pflicht: art, titel, '
        + 'status, urheber). Mit `id` entsteht eine neue Fassung: Schick nur die geänderten '
        + 'Felder und ein kurzes `warum`; alles andere bleibt wie in der letzten Fassung, ein '
        + 'ausdrückliches null leert ein Feld. Gelöscht wird nichts: Falsches wird verworfen '
        + '(status verworfen, mit warum). Eine Sperre gibt es nur an verworfenen Einträgen, '
        + 'höchstens zehn. Ein fehlerhafter Aufruf nennt alle Verstöße mit Eintrag, Feld und '
        + 'Prüfung; die Antwort auf einen gelungenen zeigt die gespeicherten Einträge mit ihren '
        + `IDs. ${beschreibeArten()} ${BUCH_BEGRIFFE}`,
      inputSchema: {
        eintraege: z.array(EINTRAG_SCHEMA).describe('Die Einträge dieses Aufrufs, neue und geänderte gemischt'),
        umzug_abgeschlossen: z.boolean().optional().describe(
          'Nur im letzten Schreibaufruf des Umzugs: true schließt den Umzug der alten Grundlagen ab. '
          + 'Danach liefern die Verfahren die neuen Grundlagen. Die Liste darf dann leer sein.',
        ),
      },
    },
    async ({ eintraege, umzug_abgeschlossen }) => {
      const { text: antwort, fehler } = await buch().schreibe(eintraege as Record<string, unknown>[], { umzugAbschliessen: umzug_abgeschlossen === true })
      return { ...text(antwort), ...(fehler ? { isError: true } : {}) }
    },
  )

  server.registerTool(
    TOOL_SUCHEN,
    {
      title: 'Trainingsbuch durchsuchen',
      annotations: LESEN_INTERN,
      description:
        'Durchsucht das Trainingsbuch des Athleten nach Art, Status, Woche, Block oder '
        + 'Änderungen seit einem Tag. Mit `fassungen: true` kommen alle früheren Fassungen je '
        + 'Eintrag samt Warum mit (z. B. „Wie lautete die Ampel im Oktober?"). Die Antwort '
        + `steht im selben Format, das ${TOOL_SCHREIBEN} annimmt. Die geltenden Grundlagen `
        + 'liefern get_playbook_week und get_playbook_season schon mit; suche für Erledigtes, '
        + `Verworfenes, Einträge einer Woche und frühere Fassungen. ${BUCH_BEGRIFFE}`,
      inputSchema: {
        art: z.enum(ARTEN).optional().describe('Nur Einträge dieser Art'),
        status: z.enum(STATUS).optional().describe('Nur Einträge mit diesem Status'),
        woche: KW_SCHEMA.optional(),
        block: z.string().regex(/^e\d+$/, 'ID eines Eintrags, z. B. e12').optional().describe('Nur Einträge, die für diesen Block gelten (ID)'),
        seit: DATUM_SCHEMA.optional().describe('Nur Einträge mit einer Fassung an diesem Tag oder später (YYYY-MM-DD)'),
        fassungen: z.boolean().default(false).describe('Alle Fassungen je Eintrag mitliefern (Default: nein)'),
      },
    },
    async filter => text(await buch().suche(filter)),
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

/**
 * Der Anhang von Woche und Saison (ADR-0012): *Zu klären*, die geltenden Grundlagen des
 * Athleten und die Titel seiner Sperren, als eigener Text-Block hinter dem Verfahren. Leer, solange das
 * Buch nichts davon enthält. Ist D1 gerade nicht lesbar, bleibt das Verfahren nutzbar und
 * sagt das in einem Satz.
 */
async function grundlagenAnhang({ db, userId, jetzt }: McpKontext): Promise<string[]> {
  try {
    const anhang = await new Trainingsbuch(db, userId, jetzt).verfahrensAnhang(umzugsanleitung)
    return anhang ? [anhang] : []
  }
  catch (err) {
    console.error('Grundlagen für den Verfahrens-Anhang nicht gelesen:', err)
    return [`Das Trainingsbuch war eben nicht lesbar. Hol die Grundlagen bei Bedarf mit ${TOOL_SUCHEN}.`]
  }
}

/**
 * Woche und Saison variieren nach dem Zustand der Garmin-Verbindung (Issue #82): Ohne
 * gültigen Key steht ein eigener Text-Block vor dem Verfahren (`verfahrenVorspann`).
 * Der KV wird dafür erst im Tool-Aufruf gelesen — das Bauen des Servers bleibt
 * synchron. Hinter dem Verfahren stehen die Buchregeln (`trainingsbuch.md`, #95), die
 * für beide Verfahren gleich sind, und seit ADR-0012 die Grundlagen des Athleten
 * (`grundlagenAnhang`; im Umzug die Anleitung samt alten Grundlagen). Der Einstieg bleibt außen vor: Er liest den Verbindungszustand
 * ohnehin selbst und schickt in die Einstellungen, und Grundlagen gibt es dort noch keine.
 */
function registerVerfahren(server: McpServer, kontext: McpKontext): void {
  const mitVorspannUndAnhang = (verfahren: string) => async () => {
    const [vorspann, anhang] = await Promise.all([verfahrenVorspann(kontext), grundlagenAnhang(kontext)])
    return { content: [...vorspann, verfahren, verfahrenTrainingsbuch, ...anhang].map(t => ({ type: 'text' as const, text: t })) }
  }

  server.registerTool(
    'get_playbook_week',
    { title: 'Arbeitsweise: Woche', annotations: LESEN_INTERN, description: VERFAHREN_WOCHE_BESCHREIBUNG, inputSchema: {} },
    mitVorspannUndAnhang(verfahrenWoche),
  )

  server.registerTool(
    'get_playbook_season',
    { title: 'Arbeitsweise: Saison', annotations: LESEN_INTERN, description: VERFAHREN_MAKRO_BESCHREIBUNG, inputSchema: {} },
    mitVorspannUndAnhang(verfahrenMakro),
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
  registerVerfahren(server, kontext)

  return server
}
