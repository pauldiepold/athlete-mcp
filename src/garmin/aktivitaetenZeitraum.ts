/**
 * Aktivitäten eines Zeitraums für einen Athleten holen, **ohne den aufrufenden Lauf
 * zu gefährden** — das Stück, das der Cron an seinen Körperdaten-Lauf anhängt
 * (ADR-0004: gleiche Quelle, gleicher Key, gleicher Lauf). Die Erstbefüllung über die
 * Queue importiert seit Issue #78 selbst, weil sie bei einem 429 abbrechen muss.
 *
 * Bewusst neben `holeKoerperdatenTage` und nicht darin: Die Körperdaten haben ihren
 * eigenen, beobachteten Zustand (Fehler-Marker, Erstbefüllungs-Fall), und der hängt
 * an ihren Tagen. Ein Aktivitäts-Import, der scheitert, soll die Körperdaten-Bilanz
 * nicht umfärben — er hinterlässt eine Logzeile und eine eigene Bilanz und wird beim
 * nächsten Lauf ohnehin wiederholt, weil seine Tage offen bleiben. Den Fehler-Marker
 * setzt er deshalb nicht; ein abgelehnter Key fällt schon im Körperdaten-Teil auf.
 */

import { importiereAktivitaeten } from "./aktivitaetImport.js";
import type { AktivitaetQuelle, AktivitaetStore, ImportBilanz } from "./aktivitaetImport.js";
import type { GarminClient } from "./garminClient.js";
import { buildGarminClient } from "./koerperdatenLive.js";

/** Was ein Aktivitäts-Teil erreicht hat — oder warum er gar nicht lief. */
export type AktivitaetenLaufBilanz = ImportBilanz | { fehler: string };

export interface AktivitaetenLaufOptionen {
  kv: KVNamespace;
  store: AktivitaetStore;
  userId: string;
  start: string;
  end: string;
  /** Wie die Logzeile anfängt, etwa „Cron Aktivitäten". */
  etikett: string;
  /** Höchstens so viele Aktivitäten herunterladen (`ImportOptionen.hoechstens`); Default unbegrenzt. */
  hoechstens?: number;
  buildClient?: (kv: KVNamespace, userId: string) => Promise<GarminClient>;
  log?: (nachricht: string) => void;
  logFehler?: (nachricht: string) => void;
}

/** Holt die Aktivitäten von [start, end]. **Wirft nie.** */
export async function holeAktivitaetenZeitraum({
  kv,
  store,
  userId,
  start,
  end,
  etikett,
  hoechstens,
  buildClient = buildGarminClient,
  log = console.log,
  logFehler = console.error,
}: AktivitaetenLaufOptionen): Promise<AktivitaetenLaufBilanz> {
  try {
    const quelle: AktivitaetQuelle = await buildClient(kv, userId);
    const bilanz = await importiereAktivitaeten({ quelle, store, userId, start, end, hoechstens, logFehler });
    log(
      `${etikett} ${userId} ${start}–${end}: ${bilanz.gefunden} gefunden, ` +
        `${bilanz.importiert} importiert, ${bilanz.gescheitert.length} gescheitert` +
        (bilanz.aufgeschoben ? `, ${bilanz.aufgeschoben} aufgeschoben` : "") +
        (bilanz.gescheitert.length ? ` (${bilanz.gescheitert.map((g) => g.id).join(", ")})` : ""),
    );
    return bilanz;
  } catch (err) {
    const fehler = (err as Error).message;
    logFehler(`${etikett} ${userId} ${start}–${end}: ${fehler}`);
    return { fehler };
  }
}
