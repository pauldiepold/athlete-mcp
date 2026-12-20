/**
 * Der **Import** von Aktivitäten (ADR-0004): für einen Zeitraum bei Garmin suchen und
 * jede noch nicht archivierte Aktivität vollständig holen — Detail-JSON, FIT-Original,
 * daraus Runden, Session-Werte und Verläufe — und ablegen.
 *
 * Die eine Stelle, die Read-Through, Cron und Erstbefüllung gemeinsam haben — das
 * Gegenstück zum Hol-Lauf der Körperdaten, aber ohne dessen Fehler-Marker. **Welcher** Zeitraum geholt wird, entscheiden die
 * Aufrufer.
 *
 * Zwei Regeln tragen das Ganze:
 * - **Eine archivierte Aktivität wird nie noch einmal heruntergeladen.** Die Suche
 *   kostet einen Abruf je 100 Treffer, egal wie viele Tage; das FIT dagegen einen je
 *   Aktivität. Wiederholte Läufe über dasselbe Fenster sind damit billig, und
 *   deshalb darf der Cron jeden Morgen das ganze Nachlauffenster absuchen — auch eine
 *   spät synchronisierte Uhr fällt so noch auf.
 * - **Ein Tag gilt erst als abgefragt, wenn alle seine Aktivitäten im Archiv sind.**
 *   Anders als bei den Körperdaten gibt es für einen Tag ohne Aktivität keine Zeile,
 *   die das Nachfragen beenden könnte — der Ruhetag ist der Normalfall. Deshalb führt
 *   das Archiv neben den Aktivitäten die *abgefragten Tage*. Scheitert der Import
 *   einer Aktivität, bleibt ihr Tag offen und wird beim nächsten Mal wieder versucht.
 *   Markiert wird **fortlaufend**, Tag für Tag, sobald dessen Aktivitäten geschrieben
 *   sind (Issue #81) — ein abgebrochener Lauf hinterlässt so seinen Fortschritt.
 */

import { leseFitZip } from "./fitAktivitaet.js";
import type { FitAktivitaet, Verlaeufe } from "./fitAktivitaet.js";
import { formatAktivitaet } from "./formatAktivitaet.js";
import type { Aktivitaet, RawAktivitaetSuche } from "./formatAktivitaet.js";
import { GarminAbrufFehler, istRateLimit } from "./garminClient.js";
import type { GarminClient } from "./garminClient.js";
import { GarminKeyUngueltig } from "./garminZugang.js";
import { addDays } from "./koerperdatenNachlauf.js";

/** Was je Aktivität neben der Zeile in D1 in R2 landet. Vernichtet wird nichts. */
export interface AktivitaetBlobs {
  /** Das ZIP aus dem `download-service`; `null` bei einer von Hand angelegten Aktivität. */
  original: Uint8Array | null;
  /** Das rohe Detail-JSON, unverändert. */
  detail: string;
  /** Die Verläufe in voller Auflösung, spaltenweise; `null`, wenn das FIT keine trägt. */
  verlaeufe: Verlaeufe | null;
}

/** Das Archiv der Aktivitäten (D1 + R2 in `AktivitaetArchive`). */
export interface AktivitaetStore {
  /** Archivierte Aktivitäten mit Datum in [start, end], nach Startzeit aufsteigend. */
  readRange(userId: string, start: string, end: string): Promise<Aktivitaet[]>;
  read(userId: string, id: number): Promise<Aktivitaet | null>;
  /** Welche der übergebenen Ids schon archiviert sind. */
  vorhandeneIds(userId: string, ids: number[]): Promise<Set<number>>;
  /** Die als abgefragt markierten Tage in [start, end]. */
  abgefragteTage(userId: string, start: string, end: string): Promise<Set<string>>;
  schreibe(userId: string, aktivitaet: Aktivitaet, blobs: AktivitaetBlobs): Promise<void>;
  markiereTage(userId: string, tage: string[]): Promise<void>;
  leseVerlaeufe(userId: string, id: number): Promise<Verlaeufe | null>;
}

/** Garmin aus der Sicht des Imports — der `GarminClient` erfüllt das. */
export type AktivitaetQuelle = Pick<
  GarminClient,
  "sucheAktivitaeten" | "getAktivitaetDetail" | "getAktivitaetFit"
>;

export interface ImportBilanz {
  /** Wie viele Aktivitäten die Suche im Zeitraum fand. */
  gefunden: number;
  /** Wie viele davon neu ins Archiv kamen. */
  importiert: number;
  /** Die Aktivitäten, deren Import scheiterte — ihr Tag bleibt offen. */
  gescheitert: { id: number; date: string; fehler: string }[];
  /**
   * Wie viele neue Aktivitäten wegen `hoechstens` nicht mehr geholt wurden — ihre Tage
   * bleiben offen. Fehlt, wenn nichts aufgeschoben wurde.
   */
  aufgeschoben?: number;
}

export interface ImportOptionen {
  quelle: AktivitaetQuelle;
  store: AktivitaetStore;
  userId: string;
  /** YYYY-MM-DD, inklusive. */
  start: string;
  /** YYYY-MM-DD, inklusive. */
  end: string;
  /**
   * Welche Tage nach dem Lauf als abgefragt gelten sollen. Default: alle in
   * [start, end]. Der Read-Through gibt nur die gebrauchten an — wie bei den
   * Körperdaten wird ein mitgeholter Tag nicht nebenbei mitverbucht.
   */
  tage?: string[];
  /**
   * Höchstens so viele Aktivitäten herunterladen; der Rest bleibt für den nächsten
   * Lauf offen. Für den Read-Through hinter einem MCP-Tool: Jede neue Aktivität kostet
   * zwei Abrufe, und ein Zeitraum über Monate dauerte sonst länger, als ein Chat auf
   * ein Tool wartet. Default: unbegrenzt (Cron und Erstbefüllung, denen niemand zusieht).
   */
  hoechstens?: number;
  /**
   * Bei einem 429 abbrechen (werfen), statt die übrigen Aktivitäten in dasselbe
   * Rate-Limit zu schicken. Für die Erstbefüllung über die Queue (Issue #78): Sie
   * wiederholt den ganzen Monat später, und was bis dahin geschrieben ist, bleibt.
   * Default aus — Read-Through und Cron sammeln den Fehler wie jeden anderen.
   */
  abbruchBeiRateLimit?: boolean;
  /**
   * Nach jeder geschriebenen Aktivität aufgerufen. Für die Erstbefüllung, die auch dann
   * zählen will, was geschrieben ist, wenn der Import danach an einem 429 abbricht.
   */
  beiImport?: () => void;
  logFehler?: (nachricht: string) => void;
}

function alleTage(start: string, end: string): string[] {
  const tage: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) tage.push(d);
  return tage;
}

/** Eine Aktivität vollständig holen: Detail, FIT, geparst. */
async function holeEine(
  quelle: AktivitaetQuelle,
  treffer: RawAktivitaetSuche,
  logFehler: (nachricht: string) => void,
): Promise<{ aktivitaet: Aktivitaet; blobs: AktivitaetBlobs }> {
  const detail = await quelle.getAktivitaetDetail(treffer.activityId);

  // Eine von Hand angelegte Aktivität hat kein FIT — dann eben Eckdaten ohne Runden.
  let original: Uint8Array | null = null;
  let fit: FitAktivitaet | null = null;
  if (!treffer.manualActivity) {
    try {
      original = await quelle.getAktivitaetFit(treffer.activityId);
    } catch (err) {
      // 404/410: Garmin hat zu dieser Aktivität (dauerhaft) kein FIT — wie „kein FIT“
      // behandeln, sonst bliebe der Tag für immer offen und jeder Aufruf verbrauchte Budget.
      if (!(err instanceof GarminAbrufFehler && (err.status === 404 || err.status === 410))) throw err;
      logFehler(`FIT von Aktivität ${treffer.activityId} bei Garmin nicht vorhanden (HTTP ${err.status})`);
    }
  }
  if (original) {
    // Ein Download, der scheitert, wird wiederholt (er wirft weiter oben durch). Ein
    // FIT, das sich nicht lesen lässt, bleibt dagegen unlesbar — es als Fehlschlag zu
    // behandeln hielte seinen Tag für immer offen. Dann Eckdaten ohne Runden, und das
    // Original liegt trotzdem in R2, falls ein späterer Parser mehr damit anfangen kann.
    try {
      fit = leseFitZip(original);
    } catch (err) {
      logFehler(`FIT von Aktivität ${treffer.activityId} nicht lesbar: ${(err as Error).message}`);
    }
  }

  return {
    aktivitaet: formatAktivitaet(treffer, fit),
    blobs: { original, detail, verlaeufe: fit?.verlaeufe ?? null },
  };
}

/**
 * Sucht den Zeitraum ab und importiert, was fehlt. **Wirft**, wenn schon die Suche
 * scheitert (dann ist nichts über den Zeitraum bekannt) oder Garmin den Key ablehnt;
 * eine einzelne gescheiterte Aktivität dagegen landet in der Bilanz, und die übrigen
 * laufen weiter. Sequentiell, weil Garmin keine Rate-Limits veröffentlicht.
 */
export async function importiereAktivitaeten({
  quelle,
  store,
  userId,
  start,
  end,
  tage = alleTage(start, end),
  hoechstens = Number.POSITIVE_INFINITY,
  abbruchBeiRateLimit = false,
  beiImport,
  logFehler = console.error,
}: ImportOptionen): Promise<ImportBilanz> {
  const treffer = (await quelle.sucheAktivitaeten(start, end)).filter((t) => {
    const datum = t.startTimeLocal.slice(0, 10);
    return datum >= start && datum <= end;
  });

  const vorhanden = await store.vorhandeneIds(
    userId,
    treffer.map((t) => t.activityId),
  );

  const datum = (t: RawAktivitaetSuche) => t.startTimeLocal.slice(0, 10);
  const zuMarkieren = new Set(tage);
  const neu = treffer.filter((t) => !vorhanden.has(t.activityId));

  // Wie viele neue Aktivitäten je Tag noch ausstehen. Ein Tag wird markiert, **sobald**
  // seine letzte geschrieben ist, nicht erst am Ende (Issue #81): Ein Hintergrundlauf
  // kann mittendrin enden, und was bis dahin vollständig im Archiv ist, soll der
  // nächste Lauf nicht noch einmal fragen.
  const ausstehend = new Map<string, number>();
  for (const t of neu) ausstehend.set(datum(t), (ausstehend.get(datum(t)) ?? 0) + 1);

  // Tage ohne neue Aktivität sind mit der Suche schon vollständig — gleich markieren.
  await store.markiereTage(
    userId,
    tage.filter((d) => !ausstehend.has(d)),
  );

  let importiert = 0;
  const gescheitert: ImportBilanz["gescheitert"] = [];
  let aufgeschoben = 0;
  // Ein gescheiterter Import hält seinen Tag offen, auch wenn die übrigen gelingen.
  const gescheiterteTage = new Set<string>();

  // In Garmins Reihenfolge, also neueste zuerst: Greift `hoechstens`, fehlen die
  // ältesten — die jüngsten Einheiten sind die, nach denen gerade gefragt wird.
  for (const t of neu) {
    if (importiert + gescheitert.length >= hoechstens) {
      // Ihr Tag bleibt offen: Er erreicht die Null nie.
      aufgeschoben++;
      continue;
    }
    try {
      const { aktivitaet, blobs } = await holeEine(quelle, t, logFehler);
      await store.schreibe(userId, aktivitaet, blobs);
      importiert++;
      beiImport?.();
    } catch (err) {
      if (err instanceof GarminKeyUngueltig) throw err;
      if (abbruchBeiRateLimit && istRateLimit(err)) throw err;
      const fehler = (err as Error).message;
      gescheitert.push({ id: t.activityId, date: datum(t), fehler });
      logFehler(`Import Aktivität ${userId} ${t.activityId}: ${fehler}`);
      gescheiterteTage.add(datum(t));
      continue;
    }
    const rest = ausstehend.get(datum(t))! - 1;
    ausstehend.set(datum(t), rest);
    if (rest === 0 && zuMarkieren.has(datum(t)) && !gescheiterteTage.has(datum(t))) {
      await store.markiereTage(userId, [datum(t)]);
    }
  }

  return {
    gefunden: treffer.length,
    importiert,
    gescheitert,
    ...(aufgeschoben ? { aufgeschoben } : {}),
  };
}
