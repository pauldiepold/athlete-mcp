/**
 * Der **Hol-Lauf**: eine Liste von Tagen für einen Athleten bei Garmin holen und ins
 * Archiv schreiben — die Schleife, die der tägliche Cron und die Erstbefüllung
 * gemeinsam haben (Issue #55).
 *
 * Beide Läufe unterscheiden sich darin, **welche** Tage sie holen (`nachzuholendeTage`
 * gegen `fehlendeTage` der Erstbefüllung), und dieser Unterschied ist der fachliche Kern beider
 * — er bleibt deshalb bei ihnen. Gemeinsam ist alles danach: sequentiell durchgehen,
 * gescheiterte Tage sammeln statt abbrechen, den Fehler-Marker asymmetrisch setzen,
 * eine Bilanzzeile loggen.
 *
 * Der Grund für dieses Modul ist die **Marker-Regel**. Sie stand nach Issue #48
 * zweimal wörtlich da, und sie ist genau die Art Regel, die beim nächsten Anfassen an
 * einer Stelle nachgezogen wird und an der anderen nicht — dann meldet der Cron eine
 * Verbindung als kaputt, die die Erstbefüllung für gesund hält.
 *
 * Was hier bewusst **nicht** entschieden wird: die Form des Ergebnisses. Der Lauf gibt
 * Zahlen zurück; ob daraus eine `KoerperdatenCronBilanz` (Task-Ergebnis) oder ein
 * `ErstbefuellungLauf` (KV-Zustand) wird, bleibt beim Aufrufer.
 *
 * Nicht dabei ist `scripts/backfill-koerperdaten.ts`: Der CLI-Lauf schreibt eine
 * Fortschrittszeile pro Tag, reicht den schon geholten Probe-Tag durch und setzt gar
 * keinen Fehler-Marker — ein Mensch sieht ihm zu, deshalb ist Rechenschaft dort etwas
 * anderes. Ihn hier hindurchzuzwingen hieße, drei Callbacks einzuziehen, die nur er
 * benutzt.
 */

import { meldeErfolg, meldeFehler } from "../verbindungen.js";
import type { Koerperdaten } from "./formatKoerperdaten.js";
import { istRateLimit } from "./garminClient.js";
import type { GarminClient } from "./garminClient.js";
import { GarminKeyUngueltig } from "./garminZugang.js";
import {
  buildGarminClient,
  fetchKoerperdatenLive,
  garminFehlerMeldung,
  zeitraumStuecke,
} from "./koerperdatenLive.js";
import type { KoerperdatenStore } from "./koerperdatenReadThrough.js";

/**
 * Was ein Lauf erreicht hat — die Zahlen, aus denen die Aufrufer ihre jeweilige Form
 * bauen. Die gescheiterten Tage stehen einzeln drin, weil eine bloße Anzahl weder in
 * die Logzeile noch in eine Fehlersuche trägt.
 */
export interface HolLaufBilanz {
  /** Wie viele Tage dieser Lauf zu holen hatte. */
  offen: number;
  /** Wie viele davon im Archiv gelandet sind. */
  geschrieben: number;
  /** Die Tage, deren Live-Abruf scheiterte. */
  gescheitert: string[];
  /**
   * Gesetzt, wenn Garmin den Key abgelehnt hat — dann hilft kein zweiter Versuch, nur
   * ein neuer Key. Die Erstbefüllung über die Queue (Issue #78) hört deshalb auf,
   * statt den Monat zu wiederholen.
   */
  keyAbgelehnt?: true;
  /**
   * Gesetzt, wenn der letzte gescheiterte Abruf ein Rate-Limit (429) war. Die
   * Erstbefüllung schickt dann nicht auch noch die Aktivitäten in dasselbe Limit.
   */
  rateLimit?: true;
}

export interface HolLaufOptions {
  kv: KVNamespace;
  /** Nur `upsert` — welche Tage offen sind, hat der Aufrufer schon entschieden. */
  archiv: Pick<KoerperdatenStore, "upsert">;
  userId: string;
  /** Die zu holenden Tage, aufsteigend. Leer ist gültig: dann passiert nichts. */
  tage: string[];
  /**
   * Wie die Logzeilen dieses Laufs anfangen — „Cron Körperdaten" bzw. „Erstbefüllung".
   * In den Worker-Logs stehen beide Läufe nebeneinander; ohne das Etikett wäre nicht
   * zu sehen, welcher gerade klemmt.
   */
  etikett: string;
  /**
   * Pause zwischen zwei **Stücken** (je bis zu 31 Tage, vier Abrufe). Seit ADR-0004
   * holt ein Stück einen ganzen Zeitraum; Cron und Erstbefüllung kommen heute mit einem
   * aus. Die Pause greift erst, wenn ein Lauf mehrere Stücke hat — dann aber soll ein
   * Garmin ohne veröffentlichte Rate-Limits Luft bekommen. Sie gehört dem Aufrufer,
   * weil nur er weiß, ob ihm jemand zusieht.
   */
  pauseMs?: number;
  /**
   * Nur für Tests: der Weg zu Garmin, das Warten und die Log-Senken. Defaults sind der
   * echte Live-Pfad, ein echtes `setTimeout` und die Konsole — injiziert, damit ein
   * Testlauf weder Garmin anruft noch wirklich schläft.
   */
  buildClient?: (kv: KVNamespace, userId: string) => Promise<GarminClient>;
  fetchLive?: (client: GarminClient, start: string, end: string) => Promise<Koerperdaten[]>;
  warte?: (ms: number) => Promise<void>;
  log?: (nachricht: string) => void;
  logFehler?: (nachricht: string) => void;
}

/**
 * Holt die übergebenen Tage und schreibt sie ins Archiv.
 *
 * **Wirft**, wenn der Client gar nicht erst entsteht (kein gültiger Key,
 * `GarminKeyFehlt`) — das ist kein Tag, der scheitert, sondern ein Lauf, der nicht
 * stattfindet, und die Aufrufer hinterlassen dafür verschiedene Spuren.
 *
 * Geholt wird je **Stück** (`zeitraumStuecke`): Scheitert ein Abruf, scheitern alle
 * gebrauchten Tage darin; die übrigen Stücke laufen weiter. Lehnt Garmin den Key ab,
 * bricht der Lauf dagegen ab — jedes weitere Stück liefe in dieselbe Ablehnung, und
 * die restlichen Tage zählen als gescheitert.
 *
 * Der Fehler-Marker der Garmin-Verbindung wird **asymmetrisch** gesetzt: Ein
 * geschriebener Tag beweist, dass die Verbindung trägt; kaputt ist sie erst, wenn kein
 * einziger von mehreren offenen Tagen durchkam. Ein Lauf ohne offene Tage sagt über
 * die Verbindung nichts und lässt den Marker, wie er ist.
 */
export async function holeKoerperdatenTage({
  kv,
  archiv,
  userId,
  tage,
  etikett,
  pauseMs = 0,
  buildClient = buildGarminClient,
  fetchLive = fetchKoerperdatenLive,
  warte = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = console.log,
  logFehler = console.error,
}: HolLaufOptions): Promise<HolLaufBilanz> {
  const client = await buildClient(kv, userId);

  let geschrieben = 0;
  const gescheitert: string[] = [];
  let letzterFehler: unknown = null;
  const stuecke = zeitraumStuecke(tage);

  // Sequentiell: Garmin veröffentlicht keine Rate-Limits (ADR-0004).
  for (const [i, stueck] of stuecke.entries()) {
    if (letzterFehler instanceof GarminKeyUngueltig) {
      gescheitert.push(...stueck.tage);
      continue;
    }
    if (i > 0 && pauseMs > 0) await warte(pauseMs);

    let geholt: Map<string, Koerperdaten>;
    try {
      const daten = await fetchLive(client, stueck.start, stueck.end);
      geholt = new Map(daten.map((d) => [d.date, d]));
    } catch (err) {
      letzterFehler = err;
      gescheitert.push(...stueck.tage);
      logFehler(
        `${etikett} ${userId} ${stueck.start}–${stueck.end}: ${(err as Error).message}`,
      );
      continue;
    }

    // Geschrieben werden nur die gebrauchten Tage — ein mitgeholter, schon
    // archivierter Tag bleibt, wie er ist.
    for (const date of stueck.tage) {
      const daten = geholt.get(date);
      try {
        if (!daten) throw new Error("fehlt in der Antwort");
        await archiv.upsert(userId, date, daten);
        geschrieben++;
      } catch (err) {
        gescheitert.push(date);
        logFehler(`${etikett} ${userId} ${date}: ${(err as Error).message}`);
      }
    }
  }

  if (geschrieben > 0) {
    await meldeErfolg(kv, userId, "garmin");
  } else if (gescheitert.length > 0) {
    await meldeFehler(kv, userId, "garmin", garminFehlerMeldung(letzterFehler));
  }

  log(
    `${etikett} ${userId}: ${tage.length} offen, ${geschrieben} geschrieben, ` +
      `${gescheitert.length} gescheitert` +
      (gescheitert.length ? ` (${gescheitert.join(", ")})` : ""),
  );

  return {
    offen: tage.length,
    geschrieben,
    gescheitert,
    ...(letzterFehler instanceof GarminKeyUngueltig ? { keyAbgelehnt: true as const } : {}),
    ...(istRateLimit(letzterFehler) ? { rateLimit: true as const } : {}),
  };
}
