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

/** „unvollständig (3 Tage noch nicht geholt)" — die Marke an der Summe einer Woche. */
export function unvollstaendigMarke(tage: number): string {
  return `unvollständig (${tage} ${tage === 1 ? "Tag" : "Tage"} noch nicht geholt)`;
}

/** „2026-W25 (3 Tage), 2026-W26 (1 Tag)" */
function wochenListe(wochen: UnvollstaendigeWoche[]): string {
  return wochen.map((w) => `${w.woche} (${w.tage} ${w.tage === 1 ? "Tag" : "Tage"})`).join(", ");
}

/**
 * Der Satz an Claude, wenn ein Zeitraum offene Tage hat. Je nachdem, was der Anstoß
 * bewirkt hat:
 * - `angestossen`/`laeuft`: Der Rest kommt im Hintergrund; Claude sagt dem Athleten **einen**
 *   Satz und fragt dieselbe Frage später noch einmal. Ältere Tage (jenseits des Jahres)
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
    + "Sag dem Athleten in einem Satz, dass die Zahlen dieser Wochen noch nicht vollständig sind und nachgeladen werden, "
    + "und frag dieselbe Frage später noch einmal ab."
    + (aelterAlsJahr
      ? " Für Tage, die älter als ein Jahr sind, gilt das nicht: Dort holt nur ein erneuter Abruf desselben Zeitraums die nächsten."
      : "")
  );
}

/**
 * Die Zeilen von `trainingsUmfang`, jede Zeile einer unvollständigen Woche mit der
 * Marke `unvollstaendig` — vollständige Wochen bleiben unverändert. Eine Woche, die
 * ganz ohne Zeile ist (nichts geholt), kann hier nichts tragen; sie nennt der Hinweis.
 */
export function markiereUnvollstaendige<T extends { week: string }>(
  zeilen: T[],
  wochen: UnvollstaendigeWoche[],
): (T & { unvollstaendig?: string })[] {
  const marken = new Map(wochen.map((w) => [w.woche, unvollstaendigMarke(w.tage)]));
  return zeilen.map((z) => {
    const marke = marken.get(z.week);
    return marke ? { ...z, unvollstaendig: marke } : z;
  });
}
