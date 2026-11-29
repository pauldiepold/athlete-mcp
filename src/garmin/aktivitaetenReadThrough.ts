/**
 * Read-Through für **Aktivitäten** (archive-first, ADR-0004) — dasselbe Muster wie
 * bei den Körperdaten (`koerperdatenReadThrough`): ältere Tage aus dem Archiv, Lücken
 * und die laufenden Tage live, das Ergebnis nach Startzeit sortiert.
 *
 * Was hier anders ist als bei den Körperdaten: Eine **Lücke** ist ein Tag, der noch
 * nie *abgefragt* wurde — nicht ein Tag ohne Zeile. An den meisten Tagen gibt es keine
 * Aktivität, und ohne die Markierung der abgefragten Tage fragte jeder Aufruf über
 * einen Ruhetag erneut bei Garmin nach (`AktivitaetStore.abgefragteTage`).
 *
 * Heute und gestern kommen immer live — heute, weil der Athlet gerade erst vom Lauf
 * zurück sein kann, gestern, weil eine Uhr oft erst am Morgen synchronisiert. Das
 * kostet einen Suchabruf; schon archivierte Aktivitäten werden dabei nicht noch einmal
 * heruntergeladen.
 *
 * Reine Orchestrierung gegen die Store-Schnittstelle und einen Import-Callback — D1,
 * R2 und Garmin bleiben außen vor.
 */

import type { AktivitaetStore, ImportBilanz } from "./aktivitaetImport.js";
import type { Aktivitaet } from "./formatAktivitaet.js";
import { zeitraumStuecke } from "./koerperdatenLive.js";
import { addDays } from "./koerperdatenNachlauf.js";
import { laufendeTage } from "./koerperdatenReadThrough.js";

/**
 * Wie viele Aktivitäten ein einzelner Tool-Aufruf höchstens neu herunterlädt. Jede
 * kostet zwei Abrufe bei Garmin (Detail, FIT) und eine Weile; eine Frage nach drei
 * Monaten ließe den Chat sonst eine Minute und mehr warten. 20 deckt gut zwei Wochen
 * eines fleißigen Läufers — mehr als das füllen Cron und Erstbefüllung ohnehin. Der Rest
 * bleibt offen, und der nächste Aufruf holt die nächsten.
 */
export const IMPORT_JE_ABRUF = 20;

export interface AktivitaetenRangeOptionen {
  store: Pick<AktivitaetStore, "readRange" | "abgefragteTage">;
  /**
   * Importiert einen Zeitraum (höchstens 31 Tage) und markiert `tage` als abgefragt —
   * in der Regel `importiereAktivitaeten` mit dem Client des Athleten. Ein Callback,
   * damit der Aufrufer die Live-Versuche beobachten kann (Fehler-Marker).
   */
  importiere: (start: string, end: string, tage: string[]) => Promise<ImportBilanz>;
  userId: string;
  start: string;
  end: string;
  /** Heutiges Datum YYYY-MM-DD in der Zeitzone des Athleten. */
  heute: string;
}

export interface AktivitaetenRangeErgebnis {
  aktivitaeten: Aktivitaet[];
  /** Prosa zu gescheiterten Live-Abrufen, als eigener Block vor dem JSON (wie bei den Körperdaten). */
  hinweise: string[];
  /** Wie viele neue Aktivitäten wegen der Grenze je Abruf noch fehlen. */
  aufgeschoben: number;
}

function aufzaehlung(tage: string[]): string {
  return tage.length === 1 ? tage[0]! : `${tage.slice(0, -1).join(", ")} und ${tage.at(-1)}`;
}

/**
 * Aktivitäten für [start, end]. Scheitert ein Stück ganz (die Suche), wird für seine
 * Tage geliefert, was archiviert ist, und ein Hinweis sagt, dass womöglich etwas
 * fehlt. Scheitert eine einzelne Aktivität, nennt der Hinweis sie beim Datum.
 */
export async function getAktivitaetenRange({
  store,
  importiere,
  userId,
  start,
  end,
  heute,
}: AktivitaetenRangeOptionen): Promise<AktivitaetenRangeErgebnis> {
  const abgefragt = await store.abgefragteTage(userId, start, end);
  const laufend = laufendeTage(heute);
  const hinweise: string[] = [];

  const gebraucht: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    // Ein Tag in der Zukunft hat noch nichts; ihn zu holen kostete nur einen Abruf.
    if (d > heute) break;
    if (!abgefragt.has(d) || laufend.has(d)) gebraucht.push(d);
  }

  let aufgeschoben = 0;
  // Neueste Stücke zuerst: Ist der Import je Abruf begrenzt, soll das Budget bei den
  // jüngsten Einheiten landen — nach denen wird gerade gefragt.
  for (const stueck of zeitraumStuecke(gebraucht).reverse()) {
    try {
      const bilanz = await importiere(stueck.start, stueck.end, stueck.tage);
      aufgeschoben += bilanz.aufgeschoben ?? 0;
      for (const g of bilanz.gescheitert) {
        hinweise.push(
          `Die Aktivität vom ${g.date} (${g.id}) konnte gerade nicht von Garmin geholt werden und fehlt deshalb in den Daten. Ein späterer Abruf versucht es erneut.`,
        );
      }
    } catch (err) {
      console.error(`Live-Abruf Aktivitäten ${userId} ${stueck.start}–${stueck.end}:`, err);
      hinweise.push(
        `Der Live-Abruf der Aktivitäten für ${stueck.tage.length === 1 ? "" : "die Tage "}${aufzaehlung(stueck.tage)} ist fehlgeschlagen. Geliefert wird, was archiviert ist — Aktivitäten dieser Tage fehlen darin möglicherweise.`,
      );
    }
  }

  // Ein Satz für alle Stücke zusammen: Der Import je Abruf ist begrenzt, und wer nach
  // Monaten fragt, soll wissen, dass die Liste unvollständig ist und wie sie voll wird.
  if (aufgeschoben > 0) {
    hinweise.push(
      `${aufgeschoben} weitere ${aufgeschoben === 1 ? "Aktivität" : "Aktivitäten"} in diesem Zeitraum ${aufgeschoben === 1 ? "ist" : "sind"} noch nicht von Garmin geholt — je Abruf wird nur eine begrenzte Zahl importiert. Ein erneuter Abruf desselben Zeitraums holt die nächsten; bis dahin fehlen sie in den Daten, und zwar die ältesten.`,
    );
  }

  return { aktivitaeten: await store.readRange(userId, start, end), hinweise, aufgeschoben };
}
