/**
 * Read-through-/Lückenfüller-Orchestrierung (archive-first): liest einen
 * Datumsbereich aus dem Körperdaten-Archiv, lädt fehlende Tage live nach und
 * upsertet sie, gibt den Bereich nach Datum sortiert zurück. Heute und gestern
 * kommen dabei nie aus dem Archiv (siehe ADR-0002 koerperdaten-intraday-
 * ereignisbasiert); damit hängt jede Abfrage, die sie einschließt, an Garmins
 * Verfügbarkeit — ein gescheiterter Live-Abruf reißt die Abfrage deshalb nicht
 * ab, sondern wird zu einem Hinweis. Reine Logik gegen die KoerperdatenStore-
 * Schnittstelle + einen Live-Fetcher — D1 und Garmin bleiben außen vor
 * (siehe ADR-0001 koerperdaten-live-api-archive-first).
 */

import type { Koerperdaten } from "./formatKoerperdaten.js";
import { zeitraumStuecke } from "./koerperdatenLive.js";

/** Persistenz-Schnittstelle des Archivs (D1-Impl liefert KoerperdatenArchive). */
export interface KoerperdatenStore {
  readRange(userId: string, start: string, end: string): Promise<Koerperdaten[]>;
  upsert(userId: string, date: string, daten: Koerperdaten): Promise<void>;
}

export interface KoerperdatenRangeOptions {
  store: KoerperdatenStore;
  /**
   * Holt einen Zeitraum (höchstens 31 Tage) live und liefert jeden Tag darin. Die
   * Aufteilung in solche Stücke übernimmt diese Orchestrierung.
   */
  fetchLive: (start: string, end: string) => Promise<Koerperdaten[]>;
  userId: string;
  /** Startdatum YYYY-MM-DD (inklusive). */
  start: string;
  /** Enddatum YYYY-MM-DD (inklusive). */
  end: string;
  /** Heutiges Datum YYYY-MM-DD in der Zeitzone des Nutzers, vom Aufrufer geliefert. */
  heute: string;
}

export interface KoerperdatenRangeErgebnis {
  koerperdaten: Koerperdaten[];
  /**
   * Prosa-Hinweise zu Tagen, deren Live-Abruf gescheitert ist — gedacht als
   * eigener Content-Block vor dem JSON. Adressat ist ein LLM, dem ein Satz die
   * Konsequenz präziser transportiert als ein Flag am Tages-Objekt (das im
   * zweiten Fehlerfall ohnehin fehlt).
   */
  hinweise: string[];
}

/**
 * Tage, die nie aus dem Archiv kommen: heute, weil Garmin über den Tag nachlegt
 * (Stress, Body Battery samt Ereignissen) — und gestern, weil der Cron erst am
 * Morgen danach läuft und der Vortag davor sonst einen eingefrorenen
 * Zwischenstand trüge.
 */
export function laufendeTage(heute: string): Set<string> {
  const gestern = new Date(`${heute}T00:00:00Z`);
  gestern.setUTCDate(gestern.getUTCDate() - 1);
  return new Set([heute, gestern.toISOString().slice(0, 10)]);
}

/** „2026-03-01" oder „2026-03-01, 2026-03-02 und 2026-03-05". */
function aufzaehlung(tage: string[]): string {
  return tage.length === 1
    ? tage[0]!
    : `${tage.slice(0, -1).join(", ")} und ${tage.at(-1)}`;
}

/**
 * Prosa zu Tagen, deren Live-Abruf gescheitert ist — je nachdem, ob ein
 * Archivstand einspringt. Seit ADR-0004 scheitert ein ganzer Zeitraum auf einmal;
 * ein Satz je Tag wäre bei einem Monat eine Wand aus Wiederholungen, deshalb
 * nennt ein Satz alle Tage derselben Lage.
 */
function hinweisZumFehlschlag(tage: string[], ausArchiv: boolean): string {
  const fuer = tage.length === 1 ? "für" : "für die Tage";
  return ausArchiv
    ? `Der Live-Abruf der Körperdaten ${fuer} ${aufzaehlung(tage)} ist fehlgeschlagen. Ausgeliefert wird der zuletzt archivierte Stand — was Garmin seitdem nachgelegt hat (etwa Body-Battery-Ereignisse nach einem Training), fehlt darin möglicherweise.`
    : `Der Live-Abruf der Körperdaten ${fuer} ${aufzaehlung(tage)} ist fehlgeschlagen und es liegt kein archivierter Stand vor. ${tage.length === 1 ? "Der Tag fehlt" : "Diese Tage fehlen"} deshalb in den Daten.`;
}

/** Alle Tage in [start, end] (inklusive) als YYYY-MM-DD, aufsteigend. */
function enumerateDates(start: string, end: string): string[] {
  const dates: string[] = [];
  for (let d = start; d <= end; ) {
    dates.push(d);
    const next = new Date(`${d}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    d = next.toISOString().slice(0, 10);
  }
  return dates;
}

/**
 * Körperdaten für [start, end] (inklusive). Ältere Tage kommen aus dem Archiv;
 * jede Lücke und jeder laufende Tag (heute/gestern) wird über fetchLive geholt —
 * zusammengefasst zu Zeiträumen von höchstens 31 Tagen —, geupsertet und ins
 * Ergebnis gemischt. Scheitert ein Live-Abruf, springt für seine Tage der
 * archivierte Stand ein — oder sie fehlen; in beiden Fällen erklärt ein Hinweis,
 * was passiert ist. Ergebnis ist nach Datum aufsteigend sortiert.
 */
export async function getKoerperdatenRange({
  store,
  fetchLive,
  userId,
  start,
  end,
  heute,
}: KoerperdatenRangeOptions): Promise<KoerperdatenRangeErgebnis> {
  const vorhanden = new Map(
    (await store.readRange(userId, start, end)).map((d) => [d.date, d]),
  );

  const laufend = laufendeTage(heute);
  const hinweise: string[] = [];

  const gebraucht = enumerateDates(start, end).filter(
    (date) => !vorhanden.has(date) || laufend.has(date),
  );

  for (const stueck of zeitraumStuecke(gebraucht)) {
    let geholt: Koerperdaten[];
    try {
      geholt = await fetchLive(stueck.start, stueck.end);
    } catch (err) {
      console.error(`Live-Abruf Körperdaten ${userId} ${stueck.start}–${stueck.end}:`, err);
      const mitArchiv = stueck.tage.filter((d) => vorhanden.has(d));
      const ohne = stueck.tage.filter((d) => !vorhanden.has(d));
      if (mitArchiv.length) hinweise.push(hinweisZumFehlschlag(mitArchiv, true));
      if (ohne.length) hinweise.push(hinweisZumFehlschlag(ohne, false));
      continue;
    }

    // Nur die gebrauchten Tage schreiben: Ein mitgeholter, schon archivierter Tag
    // bleibt, wie er ist — auch mit Feldern von vor dem Umstieg.
    const nachDatum = new Map(geholt.map((d) => [d.date, d]));
    for (const date of stueck.tage) {
      const live = nachDatum.get(date);
      if (!live) continue;
      await store.upsert(userId, date, live);
      vorhanden.set(date, live);
    }
  }

  return {
    koerperdaten: [...vorhanden.values()].sort((a, b) =>
      a.date.localeCompare(b.date),
    ),
    hinweise,
  };
}
