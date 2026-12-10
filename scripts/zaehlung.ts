/**
 * Die reine Logik des Zählskripts für die Abnahme (Issue #95, #99): was über ein
 * Trainingsbuch gezählt wird und wie die Ausgabe aussieht. Ohne I/O, damit es testbar
 * ist — das Lesen über wrangler und das Messen der Antworten macht
 * `zaehle-trainingsbuch.ts`.
 *
 * Ausgegeben werden **nur Zahlen**, nie Titel oder Texte: Die Ausgabe darf in ein Issue.
 */

import type { Eintrag } from "../src/steuerung/arten.js";

/** Was über die Einträge eines Athleten gezählt wird. */
export interface Zaehlung {
  /** Einträge je Art und Status, z. B. `regel` → `{ aktiv: 4, verworfen: 1 }`. */
  jeArt: Record<string, Record<string, number>>;
  sperren: number;
  /**
   * Mögliche Duplikate: Gruppen aus mindestens zwei nicht verworfenen Einträgen mit
   * gleicher Art und gleichem Titel. Gezählt wird die Zahl der überzähligen Einträge.
   */
  moeglicheDuplikate: number;
  /** Einträge ohne Woche (Grundlagen) und mit Woche. */
  ohneWoche: number;
  mitWoche: number;
}

export function zaehle(eintraege: readonly Eintrag[]): Zaehlung {
  const jeArt: Record<string, Record<string, number>> = {};
  const gruppen = new Map<string, number>();
  let sperren = 0;
  let ohneWoche = 0;
  for (const e of eintraege) {
    const status = (jeArt[e.art] ??= {});
    status[e.stand.status] = (status[e.stand.status] ?? 0) + 1;
    if (e.stand.sperre) sperren++;
    if (e.stand.woche === null) ohneWoche++;
    if (e.stand.status !== "verworfen") {
      const schluessel = `${e.art}\u0000${e.stand.titel.trim().toLowerCase()}`;
      gruppen.set(schluessel, (gruppen.get(schluessel) ?? 0) + 1);
    }
  }
  const moeglicheDuplikate = [...gruppen.values()].reduce((summe, n) => summe + Math.max(0, n - 1), 0);
  return { jeArt, sperren, moeglicheDuplikate, ohneWoche, mitWoche: eintraege.length - ohneWoche };
}

/**
 * Die Woche mit den meisten Einträgen, bei Gleichstand die neueste. `null`, wenn kein
 * Eintrag eine Woche hat. Sie ist neben der laufenden die „vollste“ Woche der Messung.
 */
export function vollsteWoche(eintraege: readonly Eintrag[]): string | null {
  const jeWoche = new Map<string, number>();
  for (const e of eintraege) {
    if (e.stand.woche) jeWoche.set(e.stand.woche, (jeWoche.get(e.stand.woche) ?? 0) + 1);
  }
  let beste: string | null = null;
  for (const [kw, n] of jeWoche) {
    const bisher = beste === null ? -1 : jeWoche.get(beste)!;
    if (n > bisher || (n === bisher && kw > beste!)) beste = kw;
  }
  return beste;
}

/** Eine Messung der Zeichenzahl einer Antwort. */
export interface Messung {
  was: string;
  zeichen: number;
}

/** Die Ausgabe für einen Athleten: Zeilen nur mit Zählwerten und Zeichenzahlen. */
export function alsText(userId: string, zaehlung: Zaehlung, messungen: readonly Messung[], umzug: string): string {
  const zeilen = [`## ${userId}`, `Umzug: ${umzug}`];
  zeilen.push(`Einträge: ${zaehlung.ohneWoche} ohne Woche, ${zaehlung.mitWoche} mit Woche`);
  for (const art of Object.keys(zaehlung.jeArt).sort()) {
    const status = zaehlung.jeArt[art]!;
    const teile = Object.keys(status).sort().map((s) => `${s} ${status[s]}`);
    zeilen.push(`  ${art}: ${teile.join(", ")}`);
  }
  zeilen.push(`Sperren: ${zaehlung.sperren}`);
  zeilen.push(`Mögliche Duplikate (gleiche Art und Titel, nicht verworfen): ${zaehlung.moeglicheDuplikate}`);
  zeilen.push("Zeichen:");
  for (const m of messungen) zeilen.push(`  ${m.was}: ${m.zeichen}`);
  return zeilen.join("\n");
}
