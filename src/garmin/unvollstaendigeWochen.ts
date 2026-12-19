/**
 * Reines Modul: Welche **Wochen** eines Aktivitäten-Lesens unvollständig sind und was
 * die Antwort darüber sagt (Issue #113).
 *
 * Der Read-Through holt je Aufruf nur eine begrenzte Zahl Aktivitäten (`IMPORT_JE_ABRUF`);
 * die Summen darüber sehen trotzdem vollständig aus. Ein Hinweis am Anfang der Antwort
 * reicht dafür nicht — bei einer Trendfrage über Monate rechnet ein Modell mit den
 * falschen Summen weiter. Deshalb trägt jede betroffene Woche es selbst.
 */

import type { NachladenErgebnis } from "./erstbefuellung.js";
import { isoWoche } from "./isoWoche.js";

/** Eine Woche mit Tagen, deren Aktivitäten noch nicht geholt sind. */
export interface UnvollstaendigeWoche {
  /** Wochen-Key `YYYY-Www`. */
  woche: string;
  /** Wie viele Tage der Woche offen sind. */
  tage: number;
}

/** Die offenen Tage (beliebige Reihenfolge) je ISO-Woche, aufsteigend. */
export function unvollstaendigeWochen(offeneTage: string[]): UnvollstaendigeWoche[] {
  const je = new Map<string, number>();
  for (const tag of offeneTage) {
    const woche = isoWoche(tag);
    je.set(woche, (je.get(woche) ?? 0) + 1);
  }
  return [...je]
    .map(([woche, tage]) => ({ woche, tage }))
    .sort((a, b) => a.woche.localeCompare(b.woche));
}

/** „3 Tage" / „1 Tag". */
function tageText(tage: number): string {
  return `${tage} ${tage === 1 ? "Tag" : "Tage"}`;
}

/** „unvollständig (3 Tage noch nicht geholt)" — die Marke an der Summe einer Woche. */
export function unvollstaendigMarke(tage: number): string {
  return `unvollständig (${tageText(tage)} noch nicht geholt)`;
}

/** „2026-W25 (3 Tage), 2026-W26 (1 Tag)" */
function wochenListe(wochen: UnvollstaendigeWoche[]): string {
  return wochen.map((w) => `${w.woche} (${tageText(w.tage)})`).join(", ");
}

/**
 * Der Satz an Claude, wenn ein Zeitraum offene Tage hat. Je nachdem, was der Anstoß
 * bewirkt hat:
 * - `angestossen`/`laeuft`: Der Rest kommt im Hintergrund; Claude sagt dem Athleten **einen**
 *   Satz, und der Athlet fragt später noch einmal; Claude ruft nicht gleich erneut ab. Ältere Tage (jenseits des Jahres)
 *   behalten das „noch einmal abrufen".
 * - `nichts`: wie bisher — derselbe Abruf holt die nächsten.
 */
export function unvollstaendigHinweis(
  wochen: UnvollstaendigeWoche[],
  nachladen: NachladenErgebnis,
  { aelterAlsJahr }: { aelterAlsJahr: boolean },
): string {
  const betroffen = `Unvollständige Wochen (Aktivitäten noch nicht von Garmin geholt): ${wochenListe(wochen)}.`;
  if (nachladen === "nichts") {
    return `${betroffen} Ihre Summen und Listen sind zu niedrig. Denselben Zeitraum noch einmal abrufen holt die nächsten; sag dem Athleten in einem Satz, dass die Zahlen noch nicht vollständig sind.`;
  }
  const ruhig =
    nachladen === "angestossen"
      ? "Der Rest wird jetzt im Hintergrund von Garmin geholt"
      : "Der Rest wird bereits im Hintergrund von Garmin geholt";
  return (
    `${betroffen} Ihre Summen und Listen sind zu niedrig. ${ruhig}, das dauert bis etwa eine Stunde. `
    + "Sag dem Athleten in einem Satz, dass die Zahlen dieser Wochen noch nicht vollständig sind und er in etwa einer Stunde noch einmal fragen kann. "
    + "Bis dahin arbeitest du mit dem, was da ist; ein erneuter Abruf jetzt bringt nichts."
    + (aelterAlsJahr
      ? " Für Tage, die älter als ein Jahr sind, gilt das nicht: Dort holt nur ein erneuter Abruf desselben Zeitraums die nächsten."
      : "")
  );
}

/** Die Zeile einer unvollständigen Woche, in der nichts geholt ist: Nullen, keine Sportart. */
export interface LeereWochenZeile {
  week: string;
  sport: null;
  count: 0;
  distance_km: 0;
  duration_s: 0;
  duration: "0:00:00";
  elevation_gain_m: 0;
  hr_time_in_zone_s: null;
  unvollstaendig: string;
}

/**
 * Die Zeilen von `trainingsUmfang`, jede Zeile einer unvollständigen Woche mit der
 * Marke `unvollstaendig` — vollständige Wochen bleiben unverändert. Eine unvollständige
 * Woche ganz ohne Zeile (noch nichts geholt) bekommt eine Nullzeile ohne Sportart,
 * damit auch sie an ihrer Summe als unvollständig steht und nicht wie eine Ruhewoche
 * aussieht. Aufsteigend nach Woche.
 */
export function markiereUnvollstaendige<T extends { week: string }>(
  zeilen: T[],
  wochen: UnvollstaendigeWoche[],
): (T | (T & { unvollstaendig: string }) | LeereWochenZeile)[] {
  const marken = new Map(wochen.map((w) => [w.woche, unvollstaendigMarke(w.tage)]));
  const vorhanden = new Set(zeilen.map((z) => z.week));
  const markiert: (T | (T & { unvollstaendig: string }) | LeereWochenZeile)[] = zeilen.map((z) => {
    const marke = marken.get(z.week);
    return marke ? { ...z, unvollstaendig: marke } : z;
  });
  for (const [week, marke] of marken) {
    if (vorhanden.has(week)) continue;
    markiert.push({
      week, sport: null, count: 0, distance_km: 0, duration_s: 0, duration: "0:00:00",
      elevation_gain_m: 0, hr_time_in_zone_s: null, unvollstaendig: marke,
    });
  }
  return markiert.sort((a, b) => a.week.localeCompare(b.week));
}
