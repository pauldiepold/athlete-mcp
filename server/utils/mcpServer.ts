/**
 * Die Tool-Registrierung des MCP-Servers: bündelt die drei Bounded Contexts hinter
 * einer URL (ADR-0001) und ist seit ADR-0007 die Stelle, an der aus der
 * Domänen-Bibliothek unter `shared/` ein MCP-Server wird.
 *
 * Vorher lag das in `shared/index.ts` an einer `McpAgent`-Unterklasse — also im
 * Durable Object. Beide sind weg: alle Tools sind reine Request/Response-Aufrufe
 * gegen KV, D1 und R2, und stateless Streamable HTTP leistet dafür funktional dasselbe.
 * `shared/` bleibt dadurch eine Bibliothek ohne Framework-Bezug; die Verdrahtung mit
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

import { buildDashboardLinks } from '#shared/dashboardLink'
import { AktivitaetArchive } from '#shared/garmin/aktivitaetArchive'
import type { ErstbefuellungNachricht } from '#shared/garmin/erstbefuellung'
import { trainingsUmfang } from '#shared/garmin/trainingsUmfang'
import { markiereUnvollstaendige } from '#shared/garmin/unvollstaendigeWochen'
import { HOECHSTSPANNE_TAGE } from '#shared/garmin/zeitraumGrenze'
import { verlaufAusduennen } from '#shared/garmin/verlaufAusduennen'
import { PRODUKTNAME } from '#shared/produkt'
import { istKalenderwoche, KW_MUSTER } from '#shared/garmin/isoWoche'
import { ARTEN, artenMit, beschreibeArten, HOECHSTENS_SPERREN, mitSperrenGrenzen, STATUS, URHEBER } from '#shared/steuerung/arten'
import { STARTSATZ } from '#shared/steuerung/startsatz'
import { TOOL_SCHREIBEN, TOOL_SUCHEN, Trainingsbuch } from '#shared/steuerung/trainingsbuch'
import { leseWoche, listeWochen, wocheAlsMarkdown } from '#shared/steuerung/woche'
// Die Verfahrenstexte als Rohtext ins Bundle (ADR-0008). Nitro löst `.md`-Importe von
// sich aus zu einem String auf; für Vitest tut das der Plugin in vitest.config.ts.
import verfahrenOnboarding from '#shared/steuerung/verfahren/onboarding.md'
import umzugsanleitung from '#shared/steuerung/verfahren/umzug.md'
import verfahrenTraining from '#shared/steuerung/verfahren/training.md'
import { DATENQUELLE_NAMEN } from '#shared/verbindungen'
import type { Datenquelle } from '#shared/verbindungen'
import { heuteInBerlin } from '#shared/zeitzone'

import { coachPlanZeitraum } from './coachPlan'
import { antwortMitHinweisen, garminAktivitaetenZeitraum, garminKoerperdatenAntwort, verfahrenVorspann } from './garminToolAntwort'
import { wochenQuellen } from './wochenQuellen'
import { DATUM_SCHEMA, imZeitraum, planZeitraum } from './zeitraumEingabe'

/**
 * Annotations je Tool-Art (Issue #75). Ohne sie behandelt claude.ai jedes Tool als
 * potenziell schreibend und destruktiv und fragt bei jedem Aufruf nach Freigabe.
 * `openWorldHint` trennt Tools, die extern nachholen (Final Surge, Garmin), von
 * reinen Lesezugriffen auf den eigenen Store.
 */
const LESEN_EXTERN: ToolAnnotations = { readOnlyHint: true, openWorldHint: true }
const LESEN_INTERN: ToolAnnotations = { readOnlyHint: true, openWorldHint: false }
// Einträge schreiben (Issue #89): nicht idempotent — derselbe Aufruf zweimal legt eine
// zweite Fassung an (oder scheitert am Duplikat-Schutz). Destruktiv ist es nicht: Jede
// Änderung ist eine neue Fassung, nichts wird überschrieben oder gelöscht.
const EINTRAEGE_SCHREIBEN: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
}

/** Eine laufende *Vertretung* am MCP-Endpunkt, mit den Namen, die Claude genannt bekommt. */
export interface McpVertretung {
  vertreter: string
  vertreterName: string
  athletName: string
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
   * Die Queue der Erstbefüllung — über sie stößt der Lesepfad das Nachladen offener Tage
   * im Hintergrund an (Issue #113). Fehlt sie (Tests), sagt die Antwort wie früher
   * „noch einmal abrufen".
   */
  erstbefuellungQueue?: Queue<ErstbefuellungNachricht>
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
  /**
   * Die laufende *Vertretung*, falls der Operator gerade für einen anderen Athleten
   * arbeitet. `userId` ist dann schon der vertretene Athlet; hier steht, wer vertritt.
   */
  vertretung?: McpVertretung | null
}

const PLAN_HINT
  = 'Liefert die GEPLANTEN Coach-Vorgaben aus Final Surge (Plan-Seite). '
    + 'Absolvierte Aktivitäten (das Ist) liefert get_activities aus Garmin.'

const BODY_HINT
  = 'Liefert rohe KÖRPERDATEN aus Garmin (HRV-Status, Schlaf, Ruhepuls, Stress/Body '
    + 'Battery, VO2max beim Laufen) — den täglichen physiologischen Zustand. Standardmäßig '
    + 'kompakt: je Tag eine Zeile wie in get_week (Ruhepuls, HRV, Schlaf, Stress, Body Battery), '
    + 'Tage ohne Daten als „keine Daten“. Mit `details: true` das volle JSON je Tag, für '
    + 'Body-Battery-Ereignisse, Schlafphasen, HRV-Baseline und VO2max. Training '
    + 'Readiness und Hauttemperatur liefert Garmin über diesen Zugang nicht; ältere Tage '
    + 'können sie im JSON noch tragen. '
    + 'Das sind NICHT die absolvierten Aktivitäten (die liefert get_activities) und NICHT der geplante '
    + 'Trainingsinhalt (Final Surge), sondern Rohwerte ohne interpretierte Tagesform.'

const AKTIVITAET_HINT
  = 'Absolvierte Aktivitäten aus Garmin — das IST (archive-first; heute und gestern immer '
    + 'live). Je Aktivität Eckdaten (Typ, Start, Distanz, Zeit, Pace in min/km, Höhenmeter, '
    + 'Ø/Max-HF, Kadenz in Schritten/min beider Beine, Leistung, Kalorien), Werte der Uhr '
    + '(Training Effect aerob/anaerob, RPE 1–10, Feel 0–100 mit 50 = normal, NP, '
    + 'Laufdynamik), Zeit in HF-Zonen 1–5 und die RUNDEN (Distanz, Zeit, Pace, Ø/Max-HF, '
    + 'Kadenz, Leistung, Höhenmeter, Intensität). Das ist NICHT der Coach-Plan (Final '
    + 'Surge) und NICHT die Körperdaten. Notizen und Beschreibungen des Athleten sind nicht '
    + 'enthalten.'

const STEUERUNG_HINT
  = 'Das Trainingsbuch des Athleten, das du im Gespräch mit ihm führst. Das ist NICHT der '
    + 'Coach-Plan aus Final Surge (get_planned_workouts) und NICHT die Körperdaten aus '
    + 'Garmin, sondern das eigene fortgeschriebene Trainingstagebuch: die Grundlagen (was '
    + 'länger gilt) plus die Wochen.'

const DASHBOARD_HINT
  = 'Die Browser-Fläche des Athleten: die Startseite (aktueller Stand der Körperdaten), '
    + 'die Körperdaten-Verläufe (Charts, Körperdaten-Index, Wochen-Sicht, Tages-Detail), '
    + 'das Trainingsbuch zum Lesen (geschrieben wird es nur hier im Chat) und die Einstellungen, in denen der Athlet '
    + 'seine Verbindungen zu Final Surge und Garmin selbst einrichtet. '
    + 'Die Links sind für alle gleich und enthalten kein Secret — wer welche Daten sieht, '
    + 'entscheidet die Anmeldung im Browser.'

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
 * gibt es kein `notifications/tools/list_changed`, und eine später hergestellte
 * Verbindung tauchte im laufenden Chat nicht auf, erst in einem neuen (Issue #89).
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
 * Der Hinweis auf einen offenen Umzug (Issue #110). Die Anleitung kommt nur über die
 * Verfahren; ein Chat, der mit `get_week` einsteigt, sähe sonst nie, dass der Umzug noch
 * aussteht. Deshalb beginnt die Woche damit, solange er läuft, und zwar statt der
 * `VERFAHRENS_ZEILE`: Beide schicken zu `get_playbook`. Die Schreib-Antwort trägt ihn
 * nicht: Beim Umzug schreibt Claude Stufe für Stufe, der Hinweis stünde dort bei jedem
 * Aufruf (Nachtrag aus der zweiten Abnahme).
 */
export const UMZUGS_HINWEIS = 'Umzug offen: Die alten Grundlagen sind noch nicht ins Trainingsbuch übertragen. '
  + 'Hast du die Umzugsanleitung noch nicht, ruf jetzt get_playbook auf. Der Umzug hat Vorrang: '
  + 'Eine Frage des Athleten beantwortest du vorher kurz und nur lesend.'

/**
 * Die eine Zeile, die jede Lese-Antwort trägt, mit der ein Trainingsgespräch beginnen
 * kann (dritte Abnahme zu #110). Der Server ist zustandslos und weiß nicht, ob der Chat
 * `get_playbook` schon geladen hat; die Beschreibung von `get_week` sagt es zwar, ist
 * beim Aufruf aber schon vorbei. Die Zeile steht deshalb in der Antwort, jedes Mal, auch
 * wenn das Verfahren längst geladen ist. So kurz wie möglich, weil sie sich wiederholt.
 */
export const VERFAHRENS_ZEILE = 'get_playbook in diesem Chat noch nicht aufgerufen? Dann zuerst das, bevor du bewertest oder ins Trainingsbuch schreibst.'

/**
 * `ergebnis` mit `zeile` als eigenem Text-Block davor. Fehler und leere Antworten
 * bleiben, wie sie sind: Ein Fehler soll als solcher dastehen, und „leer" ist für
 * `get_training_foundations` ein Signal (leeres Buch heißt Einstieg).
 */
function mitZeile<T extends { content: { type: 'text', text: string }[], isError?: boolean }>(zeile: string, ergebnis: T): T {
  if (ergebnis.isError || ergebnis.content.every(b => b.text === '')) return ergebnis
  return { ...ergebnis, content: [{ type: 'text' as const, text: zeile }, ...ergebnis.content] }
}

/** Ein Handler, dessen Antwort die `VERFAHRENS_ZEILE` trägt. */
function mitVerfahrenszeile<A extends unknown[], T extends { content: { type: 'text', text: string }[], isError?: boolean }>(
  handler: (...args: A) => T | Promise<T>,
): (...args: A) => Promise<T> {
  return async (...args) => mitZeile(VERFAHRENS_ZEILE, await handler(...args))
}

/**
 * Jedes Eingabeschema strikt (dritte Abnahme zu #110): Ein unbekannter Parameter, etwa
 * `kw` aus einem zwischengespeicherten alten Schema, wird beim Namen gemeldet, statt dass
 * Zod ihn still verwirft und nur das fehlende Pflichtfeld nennt. Die Einträge des
 * Schreib-Tools bleiben dabei bewusst `looseObject` (siehe `EINTRAG_SCHEMA`).
 */
function strikt<S extends z.ZodRawShape>(shape: S) {
  return z.strictObject(shape)
}

const KW_SCHEMA = z
  .string()
  .refine(istKalenderwoche, 'Woche im ISO-Format YYYY-Www, die es gibt, z. B. 2026-W25')
  .describe('Kalenderwoche im ISO-Format YYYY-Www (z. B. 2026-W25)')

/** Final-Surge-Kontext: per-user Zugangsdaten + gecachte Session aus dem KV. */
function registerFinalSurge(server: McpServer, kontext: McpKontext): void {
  const fetchPlanned = async (start: string, end: string) => {
    const workouts = await coachPlanZeitraum(kontext, start, end)
    if (workouts === null) return nichtVerbunden('finalsurge', kontext.origin)
    return text(JSON.stringify(workouts, null, 2))
  }

  // Ein Tool für Zeitraum und „die nächsten Tage“: Ohne Datum gilt heute plus sechs Tage.
  server.registerTool(
    'get_planned_workouts',
    {
      title: 'Coach-Plan',
      annotations: LESEN_EXTERN,
      description: `Geplante Workouts eines Datumsbereichs; ohne Angabe heute und die sechs Tage danach, mit nur einem Datum die Woche ab dem Start oder bis zum Ende. ${PLAN_HINT}`,
      inputSchema: strikt({
        start_date: DATUM_SCHEMA.optional().describe('Startdatum YYYY-MM-DD (inklusive), Default heute'),
        end_date: DATUM_SCHEMA.optional().describe('Enddatum YYYY-MM-DD (inklusive), Default Startdatum plus sechs Tage'),
      }),
    },
    mitVerfahrenszeile(({ start_date, end_date }) => {
      const { start, end } = planZeitraum(start_date, end_date, heuteInBerlin())
      return imZeitraum(start, end, Number.POSITIVE_INFINITY, fetchPlanned)
    }),
  )
}

/**
 * Garmin-Kontext: archive-first aus D1 lesen; heute/gestern und Lücken live nachladen
 * und upserten. Was dabei passiert, steht in `garminToolAntwort`.
 */
function registerGarmin(server: McpServer, kontext: McpKontext): void {
  // Ein Tool für Tag und Zeitraum: Ohne Enddatum ist es der eine Tag.
  server.registerTool(
    'get_body_metrics',
    {
      title: 'Körperdaten',
      annotations: LESEN_EXTERN,
      description: `Körperdaten eines Tages oder Datumsbereichs (archive-first; heute und gestern immer live). ${BODY_HINT}`,
      inputSchema: strikt({
        start_date: DATUM_SCHEMA.describe('Startdatum YYYY-MM-DD (inklusive)'),
        end_date: DATUM_SCHEMA.optional().describe('Enddatum YYYY-MM-DD (inklusive), Default Startdatum'),
        details: z.boolean().default(false).describe('Volles JSON je Tag statt einer Zeile (Default: nein)'),
      }),
    },
    mitVerfahrenszeile(({ start_date, end_date, details }) =>
      imZeitraum(start_date, end_date ?? start_date, HOECHSTSPANNE_TAGE.koerperdaten,
        (start, end) => garminKoerperdatenAntwort(kontext, start, end, { details }))),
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
      inputSchema: strikt({
        start_date: DATUM_SCHEMA.describe('Startdatum YYYY-MM-DD (inklusive)'),
        end_date: DATUM_SCHEMA.describe('Enddatum YYYY-MM-DD (inklusive)'),
      }),
    },
    mitVerfahrenszeile(({ start_date, end_date }) =>
      imZeitraum(start_date, end_date, HOECHSTSPANNE_TAGE.aktivitaeten, async (start, end) => {
        const { hinweise, aktivitaeten } = await leseZeitraum(start, end)
        return antwort(hinweise, aktivitaeten)
      })),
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
      inputSchema: strikt({
        id: z.number().int().describe('Die Id der Aktivität aus get_activities'),
        streams: z.boolean().default(false).describe('Verläufe mitliefern (Default: nein)'),
        resolution: z
          .number()
          .int()
          .min(10)
          .max(5000)
          .default(500)
          .describe('Höchstens so viele Punkte je Verlauf (Default 500)'),
      }),
    },
    mitVerfahrenszeile(async ({ id, streams, resolution }) => {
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
    }),
  )

  server.registerTool(
    'get_training_volume',
    {
      title: 'Umfang und Intensität',
      annotations: LESEN_EXTERN,
      description:
        'Umfang je ISO-Woche (Wochen-Key YYYY-Www wie im Trainingsbuch) und Sportart: '
        + 'Anzahl, km, Zeit, Höhenmeter und die Zeit in HF-Zonen 1–5, wie Garmin sie je '
        + 'Aktivität rechnet. Eine Woche mit Tagen, die noch nicht von Garmin geholt sind, trägt `unvollstaendig` an der Zeile (ist noch nichts geholt, steht sie als Zeile ohne Sportart mit Nullen da). '
        + 'Sonst wird nichts berechnet — keine Belastungsmodelle; die '
        + 'Deutung bleibt beim Gespräch. Für Trends über Wochen und Monate. '
        + 'Grundlage sind dieselben Aktivitäten wie bei get_activities.',
      inputSchema: strikt({
        start_date: DATUM_SCHEMA.describe('Startdatum YYYY-MM-DD (inklusive)'),
        end_date: DATUM_SCHEMA.describe('Enddatum YYYY-MM-DD (inklusive)'),
      }),
    },
    mitVerfahrenszeile(({ start_date, end_date }) => imZeitraum(start_date, end_date, HOECHSTSPANNE_TAGE.umfang, async (start, end) => {
      const { hinweise, aktivitaeten, unvollstaendig, wochen } = await leseZeitraum(start, end)
      // Summen sehen vollständig aus, auch wenn sie es nicht sind — deshalb hier ein
      // Satz mehr als bei get_activities, wo eine fehlende Einheit auffällt.
      return antwort(
        unvollstaendig
          ? ['Die Summen unten sind zu niedrig: Noch nicht alle Aktivitäten des Zeitraums sind geholt. Wie es weitergeht, steht im Hinweis darunter.', ...hinweise]
          : hinweise,
        markiereUnvollstaendige(trainingsUmfang(aktivitaeten), wochen),
      )
    })),
  )
}

/** Steuerungs-Kontext: das Trainingsbuch in D1 (Grundlagen und Wochen), geschrieben nur über Claude (ADR-0011). */
function registerSteuerung(server: McpServer, kontext: McpKontext): void {
  const { userId, db } = kontext

  // Die Grundlagen des Athleten, anders als im Anhang von `get_playbook` (Nachtrag #112
  // zu ADR-0012) alle ganz. Im Umzug nur die Prüfansicht: Prüfliste und angelegte Einträge
  // (dritte Abnahme zu #110). Leer, wenn das Buch leer ist: Das ist das „leer heißt
  // Einstieg“ der Verfahrenstexte. Mit `legacy: true` kommen die alten Grundlagen, auch
  // nach dem Umzug (#95); ein eigenes Tool dafür gibt es nicht.
  server.registerTool(
    'get_training_foundations',
    {
      title: 'Grundlagen lesen',
      annotations: LESEN_INTERN,
      description:
        'Liefert die Grundlagen des Athleten neu wie im Anhang von get_playbook, aber alle '
        + 'ganz statt teils als Zeile (Zu klären, die geltenden Einträge ohne Woche, '
        + 'die Titel der Sperren). Solange der Umzug der alten Grundlagen läuft, nur die Prüfliste '
        + 'und die schon angelegten Einträge. Nur aufrufen, wenn sich mitten im Gespräch etwas geändert '
        + 'hat oder du das Ganze brauchst; zu Gesprächsbeginn reicht das Verfahren. Mit `legacy: true` kommen die alten '
        + 'Grundlagen als Markdown, auch nach dem Umzug. Leer, wenn das Trainingsbuch noch '
        + `keine Grundlagen hat. ${STEUERUNG_HINT}`,
      inputSchema: strikt({
        legacy: z.boolean().default(false).describe('Die alten Grundlagen im früheren Format liefern (Default: nein)'),
      }),
    },
    async ({ legacy }) => {
      const buch = new Trainingsbuch(db, userId, kontext.jetzt)
      if (legacy) {
        return mitZeile(VERFAHRENS_ZEILE, text(await buch.legacyGrundlagen() || 'Dieser Athlet hat keine Grundlagen im alten Format.'))
      }
      const grundlagen = await buch.grundlagenGanz()
      // Im Umzug die Prüfansicht ohne Zeile: Sie schickt selbst zu get_playbook.
      if (grundlagen.umzug) return text(grundlagen.text)
      return mitZeile(VERFAHRENS_ZEILE, text(grundlagen.text ?? ((await buch.hatGrundlagen())
        ? `Das Trainingsbuch hat gerade keine geltenden Grundlagen. Erledigtes und Verworfenes findet ${TOOL_SUCHEN}.`
        : '')))
    },
  )

  // Beide Tools kennen Wochen im alten Format (Legacy) und Wochen mit Einträgen (#91). Die
  // Zusammensetzung steht in `#shared/steuerung/woche` und ist dieselbe, die das Web zeigt (#92).
  server.registerTool(
    'list_weeks',
    {
      title: 'Wochen auflisten',
      annotations: LESEN_INTERN,
      description:
        'Listet die Wochen des Trainingsbuchs als JSON-Array von Wochen-Keys (kw, YYYY-Www, '
        + 'aufsteigend; leer, wenn es keine gibt): Wochen im alten Format, Wochen mit '
        + 'Einträgen und Wochen mit Aktivitäten aus Garmin, jede einmal. Lesen mit get_week.',
      inputSchema: strikt({}),
    },
    async () => text(JSON.stringify(await listeWochen(db, userId))),
  )

  server.registerTool(
    'get_week',
    {
      title: 'Woche lesen',
      annotations: LESEN_EXTERN,
      description:
        'Zu Beginn eines Trainingsgesprächs zuerst get_playbook aufrufen: Es bringt die '
        + 'Arbeitsweise und die Grundlagen des Athleten, ohne die du die Woche weder bewertest noch '
        + 'ins Trainingsbuch schreibst. '
        + 'Liefert eine Woche des Trainingsbuchs in einem Aufruf: Wochenkopf (sein Status ist '
        + 'der Status der Woche), Rückblick und je Datum den Coach-Plan aus Final Surge, die '
        + 'Körperdaten kompakt (Ruhepuls, HRV, Schlaf, Stress, Body Battery), den Tag (das '
        + 'vereinbarte Soll; fehlt er, ist der Coach-Plan das Soll) und die Aktivitäten aus '
        + 'Garmin mit ihrer aktivitaet_id, unter jeder Aktivität ihre Meldungen und ihre '
        + 'Bewertung. Dazu die Summe der Woche (zuerst Laufen mit Anzahl, km und Zeit, darunter '
        + 'je andere Sportart eine Zeile), die übrigen Einträge '
        + 'der Woche und alle noch aktiven offenen Punkte früherer Wochen mit ihrer '
        + 'Herkunftswoche. Ein Tag mit Schlüsseleinheit ohne Bewertung ist als „noch nicht '
        + 'besprochen“ markiert. Aktivitäten kommen archive-first, heute und gestern immer '
        + 'live; get_activities ist für die Woche nicht nötig, außer für die Tage einer alten Woche ohne neue Einträge. '
        + `Einträge stehen im Format von ${TOOL_SCHREIBEN}, Verworfenes findet ${TOOL_SUCHEN}. `
        + 'Eine Woche im alten Format kommt als ihr Markdown, unverändert, darunter die Summe; '
        + 'die Tage mit Ist kommen erst dazu, wenn die Woche einen neuen Eintrag hat. Ist Final Surge verbunden und für die Woche nichts eingetragen, sagt die '
        + 'Woche das. Leer, wenn es zu der Woche sonst nichts gibt. Mit `runden: true` kommen die '
        + 'Runden je Aktivität mit, mit `fassungen: true` die früheren Fassungen der Einträge, die mehr als eine haben, samt '
        + 'Warum, die neueste nur als Zeile mit ihrem Warum (z. B. was vor einer Einheit vereinbart war).',
      inputSchema: strikt({
        woche: KW_SCHEMA,
        runden: z.boolean().default(false).describe('Runden je Aktivität mitliefern (Default: nein)'),
        fassungen: z.boolean().default(false).describe('Frühere Fassungen je Eintrag mitliefern (Default: nein)'),
      }),
    },
    async ({ woche, runden, fassungen }) => {
      const [gelesen, imUmzug] = await Promise.all([
        leseWoche(db, userId, woche, { quellen: wochenQuellen(kontext, kontext.zeitlimits), fassungen }),
        new Trainingsbuch(db, userId, kontext.jetzt).imUmzug(),
      ])
      const antwort = text(wocheAlsMarkdown(gelesen, { runden }))
      // Im Umzug steht der Hinweis auch über einer leeren Woche: Er ist das Wichtigste.
      return imUmzug
        ? { content: [{ type: 'text' as const, text: UMZUGS_HINWEIS }, ...antwort.content.filter(b => b.text !== '')] }
        : mitZeile(VERFAHRENS_ZEILE, antwort)
    },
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
  urheber: eintragsFeld(z.string().meta({ enum: [...URHEBER] }), 'Wer entschieden hat, nicht wer formuliert hat: Gibt der Athlet den Rahmen vor und Claude arbeitet ihn aus, ist es der Athlet. Beim Anlegen Pflicht.'),
  woche: eintragsFeld(z.string().meta({ pattern: KW_MUSTER.source }), `Kalenderwoche YYYY-Www. Ohne Woche gehört der Eintrag zu den Grundlagen. Bei ${artenMit(b => b.wocheAusDatum === true)} setzt der Server sie aus dem Datum.`),
  datum: eintragsFeld(z.string(), `Datum YYYY-MM-DD; bei ${artenMit(b => b.datumMitUhrzeit === true)} der Zeitpunkt YYYY-MM-DDTHH:MM (Ortszeit).`),
  bis: eintragsFeld(z.string(), `Letzter Tag YYYY-MM-DD; fehlt er, gilt nur datum (bei ${artenMit(b => b.felder.bis !== undefined)}).`),
  aktivitaet_id: eintragsFeld(z.number().int(), 'Die Id einer Aktivität aus get_activities.'),
  block: eintragsFeld(z.string(), 'ID des Blocks, für den der Eintrag gilt. Ohne Block gilt er dauerhaft.'),
  von_kw: eintragsFeld(z.string().meta({ pattern: KW_MUSTER.source }), 'Erste Kalenderwoche eines Blocks, YYYY-Www.'),
  bis_kw: eintragsFeld(z.string().meta({ pattern: KW_MUSTER.source }), 'Letzte Kalenderwoche eines Blocks, YYYY-Www.'),
  zielrennen: eintragsFeld(z.string(), 'ID des Rennens, auf das ein Block zielt.'),
  distanz_km: eintragsFeld(z.number(), `Distanz in km als Zahl, z. B. 21.1 (bei ${artenMit(b => b.felder.distanz_km !== undefined)}).`),
  zielzeit: eintragsFeld(z.string(), `Zielzeit als H:MM:SS oder M:SS, die Marke selbst (1:10:00 für „sub 70“), „unter“ oder „ca.“ in den Text (bei ${artenMit(b => b.felder.zielzeit !== undefined)}).`),
  ergebnis: eintragsFeld(z.string(), `Gelaufene Zeit als H:MM:SS oder M:SS, nach dem Rennen als neue Fassung (bei ${artenMit(b => b.felder.ergebnis !== undefined)}).`),
  aufgeraeumt: eintragsFeld(z.string(), `Tag des letzten Aufräumens der Grundlagen, YYYY-MM-DD (bei ${artenMit(b => b.felder.aufgeraeumt !== undefined)}).`),
  schluessel: eintragsFeld(z.boolean(), `Markiert eine Schlüsseleinheit (bei ${artenMit(b => b.felder.schluessel !== undefined)}).`),
  sperre: eintragsFeld(z.boolean(), `Sperrt einen verworfenen Eintrag als Fehler, den du nicht wiederholst. Höchstens ${HOECHSTENS_SPERREN}.`),
  warum: z.string().optional().meta({ description: 'Ab der zweiten Fassung Pflicht: was sich ändert und weshalb, kurz.' }),
})

const BUCH_BEGRIFFE
  = 'Eintrag, Art, Fassung, Status und Sperre sind Begriffe des Modells: Gegenüber dem '
    + 'Athleten verwendest du sie nicht, er spricht von seinem Trainingsbuch, seinen '
    + 'Grundlagen und seinen Wochen. IDs, Fassungen und das Warum erwähnst du nur, wenn '
    + 'er danach fragt.'

/**
 * Das Trainingsbuch aus Einträgen mit Fassungen (ADR-0010, Issue #89): ein Schreib-Tool
 * für Listen und eine Suche. Was für welche Art gilt, steht in der Art-Registry
 * (ADR-0015); Schema-Enum und der Teil der Beschreibung, der Felder je Art nennt, lesen
 * daraus.
 */
function registerTrainingsbuch(server: McpServer, { userId, db, bucket, jetzt, vertretung }: McpKontext): void {
  // Das Archiv der Aktivitäten liefert das Datum einer Bewertung (ADR-0013).
  const aktivitaetDatum = async (id: number) => (await new AktivitaetArchive(db, bucket).read(userId, id))?.date ?? null
  const buch = () => new Trainingsbuch(db, userId, jetzt, aktivitaetDatum, vertretung?.vertreter ?? null)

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
        + `höchstens ${HOECHSTENS_SPERREN}. Ein fehlerhafter Aufruf nennt alle Verstöße mit Eintrag, Feld und `
        + 'Prüfung; die Antwort auf einen gelungenen zeigt die gespeicherten Einträge mit ihren '
        + `IDs. ${beschreibeArten()} ${BUCH_BEGRIFFE}`,
      inputSchema: strikt({
        eintraege: z.array(EINTRAG_SCHEMA).describe('Die Einträge dieses Aufrufs, neue und geänderte gemischt'),
        umzug_abgeschlossen: z.boolean().optional().describe(
          'Nur im letzten Schreibaufruf des Umzugs: true schließt den Umzug der alten Grundlagen ab. '
          + 'Danach liefern die Verfahren die neuen Grundlagen. Die Liste darf dann leer sein.',
        ),
      }),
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
        + 'liefert get_playbook schon mit, teils als Zeile; suche für den ganzen Text, Erledigtes, '
        + 'Verworfenes, Einträge einer Woche und frühere Fassungen.',
      inputSchema: strikt({
        art: z.enum(ARTEN).optional().describe('Nur Einträge dieser Art'),
        status: z.enum(STATUS).optional().describe('Nur Einträge mit diesem Status'),
        woche: KW_SCHEMA.optional(),
        block: z.string().regex(/^e\d+$/, 'ID eines Eintrags, z. B. e12').optional().describe('Nur Einträge, die für diesen Block gelten (ID)'),
        seit: DATUM_SCHEMA.optional().describe('Nur Einträge mit einer Fassung an diesem Tag oder später (YYYY-MM-DD)'),
        fassungen: z.boolean().default(false).describe('Alle Fassungen je Eintrag mitliefern (Default: nein)'),
      }),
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
      inputSchema: strikt({}),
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
 * Frontmatter der beiden Skills standen. Seit ADR-0016 trägt **ein** Tool beide: Die
 * Trennung „Was steht heute an?" gegen „Bin ich auf Kurs für mein Ziel?" kostete mehr
 * (doppelte Grundlagen, doppelte Regeln, falsche Wahl), als sie sparte.
 *
 * Der Text selbst liegt als Markdown unter `shared/steuerung/verfahren/` — diffbar und
 * reviewbar statt als String im Code — und wird beim Build hereingezogen.
 */
const VERFAHREN_BESCHREIBUNG
  = 'Die Arbeitsweise fürs Lauftraining dieses Athleten Richtung Zielrennen, mit seinen '
    + 'Grundlagen im Anhang. Rufe dieses Tool zu Beginn auf und folge dem zurückgegebenen '
    + 'Verfahren, wann immer der Athlet über sein Training spricht – z. B. "Was steht '
    + 'heute/diese Woche an?", "Wie war mein letzter Lauf?", "Soll ich das geplante Workout '
    + 'so machen?", nach einem Soll/Ist-Vergleich, nach Kraft-/Stabitraining, beim '
    + 'Sonntagsritual (Rückblick + Entwurf der kommenden Woche), aber auch beim großen '
    + 'Bild: "Bin ich auf Kurs für mein Ziel?", "Wie sollte mein Block bis zum Rennen '
    + 'aussehen?", Periodisierung, Formtrend über Monate, Verhältnis von Coach-Plan und '
    + 'eigenem Renn-Ziel. Auch aufrufen, wenn der Athlet nur beiläufig über seine Woche, '
    + 'eine Einheit oder seine Belastung spricht.'

/**
 * Das Onboarding (Issue #50) ist der einzige Verfahrenstext mit einem *engen* Auslöser:
 * `get_playbook` zielt auf ein ganzes Themenfeld, dieses hier auf **einen Satz** — den
 * `STARTSATZ`, dessen Docblock die Begründung trägt. Deshalb steht hier
 * ausdrücklich auch, wann **nicht**.
 *
 * Der Planzustand taucht in der Beschreibung bewusst *nicht* als Auslöser auf: Beim
 * Auswählen eines Tools kennt das Modell ihn noch gar nicht, ein „wenn der Plan leer
 * ist" wäre also unprüfbar und übrig bliebe „bei Trainingsfragen" — genau die
 * Konkurrenz zum laufenden Verfahren, die wir nicht wollen. Der zustandsabhängige Weg
 * läuft andersherum: `get_playbook` liest die Grundlagen und verweist hierher.
 */
const VERFAHREN_ONBOARDING_BESCHREIBUNG
  = 'Die einmalige Ersteinrichtung des Trainingsbuchs dieses Athleten: Interview zu '
    + 'Zielrennen und Form, Anlegen der Grundlagen, Erklärung von Trainingsbuch und '
    + 'Dashboard. Rufe dieses Tool auf und folge dem zurückgegebenen Verfahren, wenn der '
    + `Athlet den Startsatz aus seiner Einrichtung schickt – „${STARTSATZ}" `
    + '– oder gleichbedeutend darum bittet, ihn einzurichten bzw. sein Trainingsbuch '
    + 'anzulegen. Nicht aufrufen bei einer bloßen Begrüßung, bei allgemeinen '
    + 'Fragen zu diesem Connector und nicht bei gewöhnlichen Trainingsfragen – dafür ist '
    + 'get_playbook da; hat der Athlet noch kein Trainingsbuch, schickt es von sich '
    + 'aus hierher.'

/**
 * Der Anhang von `get_playbook` (ADR-0012): *Zu klären*, die geltenden Grundlagen des
 * Athleten und die Titel seiner Sperren, als eigener Text-Block hinter dem Verfahren.
 * Leer, solange das Buch nichts davon enthält. Ist D1 gerade nicht lesbar, bleibt das
 * Verfahren nutzbar und sagt das in einem Satz.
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
 * `get_playbook` variiert nach dem Zustand der Garmin-Verbindung (Issue #82): Ohne
 * gültigen Key steht ein eigener Text-Block vor dem Verfahren (`verfahrenVorspann`).
 * Der KV wird dafür erst im Tool-Aufruf gelesen — das Bauen des Servers bleibt
 * synchron. Hinter dem Verfahren stehen seit ADR-0012 die Grundlagen des Athleten
 * (`grundlagenAnhang`; im Umzug die Anleitung samt alten Grundlagen). Woche, Saison und
 * Buchregeln sind seit ADR-0016 ein Text. Der Einstieg bleibt außen vor: Er liest den
 * Verbindungszustand ohnehin selbst und schickt in die Einstellungen, und Grundlagen
 * gibt es dort noch keine.
 */
function registerVerfahren(server: McpServer, kontext: McpKontext): void {
  server.registerTool(
    'get_playbook',
    { title: 'Arbeitsweise', annotations: LESEN_INTERN, description: VERFAHREN_BESCHREIBUNG, inputSchema: strikt({}) },
    async () => {
      const [vorspann, anhang] = await Promise.all([verfahrenVorspann(kontext), grundlagenAnhang(kontext)])
      return { content: [...vorspann, mitSperrenGrenzen(verfahrenTraining), ...anhang].map(t => ({ type: 'text' as const, text: t })) }
    },
  )

  server.registerTool(
    'get_playbook_onboarding',
    { title: 'Arbeitsweise: Einstieg', annotations: LESEN_INTERN, description: VERFAHREN_ONBOARDING_BESCHREIBUNG, inputSchema: strikt({}) },
    () => text(verfahrenOnboarding),
  )
}

/**
 * Der Satz, der während einer *Vertretung* vor jeder Tool-Antwort steht, auch vor
 * Fehlern und leeren Antworten (bis auf die, die das SDK schon an der Schema-Prüfung
 * scheitern lässt). Claude sitzt dann im Chat des Operators und kennt aus
 * seinem Gedächtnis dessen Training; ohne diesen Satz hielte es das Buch für seines,
 * trüge seine Fakten hinein und spräche ihn als den Athleten an. Ein Zustand, keine
 * Person: Er variiert das Verhalten, wie es ein Verfahren darf (ADR-0008).
 */
export function vertretungsSatz({ vertreterName, athletName }: McpVertretung): string {
  return `Vertretung: Du arbeitest im Trainingsbuch und mit den Daten von ${athletName}. `
    + `Im Chat sitzt ${vertreterName} und vertritt ${athletName}; ${athletName} selbst ist nicht dabei. `
    + `Was du aus deinem Gedächtnis über Training weißt, betrifft ${vertreterName} und gehört nicht in dieses Buch. `
    + `Wo das Verfahren den Athleten fragt, fragst du ${vertreterName}; die Antworten gelten für ${athletName}.`
}

/**
 * `server.registerTool` so umgebogen, dass jede Antwort mit `zeile` beginnt. Am Server
 * statt an jedem Tool, weil die Vertretung für alle gilt und ein später hinzukommendes
 * Tool sie sonst still nicht kennte.
 */
function jedeAntwortMit(server: McpServer, zeile: string): void {
  type Handler = (...args: unknown[]) => Promise<{ content: { type: 'text', text: string }[] }>
  const registriere = server.registerTool.bind(server) as (name: string, config: unknown, handler: Handler) => unknown
  ;(server as unknown as { registerTool: typeof registriere }).registerTool = (name, config, handler) =>
    registriere(name, config, async (...args) => {
      // Ein geworfener Fehler würde sonst vom SDK selbst zur Antwort gebaut, ohne Zeile.
      // Was das SDK schon bei der Schema-Prüfung ablehnt, erreicht diesen Wrapper nie;
      // dort fehlt die Zeile, die nächste Antwort trägt sie wieder.
      try {
        const ergebnis = await handler(...args)
        return { ...ergebnis, content: [{ type: 'text' as const, text: zeile }, ...ergebnis.content] }
      }
      catch (fehler) {
        const meldung = fehler instanceof Error ? fehler.message : String(fehler)
        return { isError: true, content: [{ type: 'text' as const, text: zeile }, { type: 'text' as const, text: meldung }] }
      }
    })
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

  if (kontext.vertretung) jedeAntwortMit(server, vertretungsSatz(kontext.vertretung))

  registerFinalSurge(server, kontext)
  registerGarmin(server, kontext)
  registerAktivitaeten(server, kontext)
  registerSteuerung(server, kontext)
  registerDashboard(server, kontext)
  registerVerfahren(server, kontext)

  return server
}
