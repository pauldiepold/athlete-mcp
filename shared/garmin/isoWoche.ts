/**
 * Reines Modul: die Brücke zwischen einem **Körperdaten-Tag** und der **Woche**
 * des Steuerungs-Stores. Ein Datum (`YYYY-MM-DD`) geht hinein, der Wochen-Key
 * (`YYYY-Www`) kommt heraus — genau die Form, die `SteuerungStore` als Schlüssel
 * annimmt und streng validiert (`isValidKw`).
 *
 * Warum ein eigenes Modul für eine Zeile Kalender-Arithmetik: ISO 8601 bindet die
 * Woche an ihren **Donnerstag**, nicht an ihren Kalendertag. Der 1. Januar gehört
 * deshalb oft noch ins Vorjahr (`2021-01-01` → `2020-W53`) und die letzten
 * Dezembertage oft schon ins Folgejahr (`2019-12-30` → `2020-W01`). Wer stattdessen
 * das Kalenderjahr nimmt, bekommt keinen Fehler, sondern einen **falschen
 * Schlüssel** — der Tag hinge dann still am falschen Wocheneintrag. Deshalb liegt
 * die Rechnung an einer Stelle und ist getestet.
 *
 * Rein — kein D1, kein Netz, keine Uhr und keine Zeitzone: gerechnet wird auf
 * UTC-Mitternacht, weil der Tagesblob ohnehin schon lokal datiert ist.
 */

/** `YYYY-MM-DD` — mehr Form prüfen wir nicht, den Rest erledigt `Date`. */
const DATUM_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Der Wochen-Key des Tages `datum` (`YYYY-MM-DD`), z. B. `2026-W24`. Das Jahr im
 * Schlüssel ist das **Wochen-Jahr**, nicht zwingend das Kalenderjahr des Tages.
 *
 * Wirft bei einem Wert, der kein Datum ist: ein stiller `NaN-WNaN` würde als
 * Schlüssel weitergereicht und wäre erst am leeren Wocheneintrag zu bemerken.
 */
export function isoWoche(datum: string): string {
  const d = new Date(`${datum}T00:00:00Z`);
  if (!DATUM_PATTERN.test(datum) || Number.isNaN(d.getTime())) {
    throw new Error(`Ungültiges Datum "${datum}": erwartet YYYY-MM-DD.`);
  }

  // Der Donnerstag derselben Woche entscheidet über Jahr und Nummer (ISO 8601):
  // die Woche gehört dem Jahr, in dem die meisten ihrer Tage liegen.
  const seitMontag = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - seitMontag + 3);

  const jahr = d.getUTCFullYear();
  const tagImJahr = (d.getTime() - Date.UTC(jahr, 0, 1)) / 86_400_000 + 1;
  const woche = Math.ceil(tagImJahr / 7);

  // Zweistellig, weil der Store genau das verlangt und weil ein „W7" die
  // lexikografische Sortierung der Wochen-Keys zerlegen würde.
  return `${jahr}-W${String(woche).padStart(2, "0")}`;
}

/**
 * Die Form einer Kalenderwoche, `YYYY-Www` mit W01 bis W53. Nur die Form: ob es die Woche
 * im Jahr gibt, entscheidet `istKalenderwoche`. Gedacht für das JSON-Schema der Tools.
 */
export const KW_MUSTER = /^(\d{4})-W(0[1-9]|[1-4]\d|5[0-3])$/;

/** Die Nummer der letzten ISO-Woche des Jahres: 52 oder 53. Der 28. Dezember liegt immer in ihr. */
function letzteWoche(jahr: number): number {
  return Number(isoWoche(`${String(jahr).padStart(4, "0")}-12-28`).slice(-2));
}

/**
 * Ob `kw` eine Kalenderwoche ist, die es gibt: `YYYY-Www`, W01 bis W52, und W53 nur in
 * Jahren mit 53 ISO-Wochen. **Die** Prüfung für Schema, Store, Web-Routen und Registry,
 * damit keine zweite Form daneben entsteht — vorher nahm das Schema `2026-W99` an, und
 * der Wochen-Key landete still in einer Woche des Folgejahres.
 */
export function istKalenderwoche(kw: unknown): kw is string {
  if (typeof kw !== "string") return false;
  const match = KW_MUSTER.exec(kw);
  return match !== null && Number(match[2]) <= letzteWoche(Number(match[1]));
}

/**
 * Die sieben Kalendertage der Woche `kw`, Montag bis Sonntag — die Umkehrung
 * von `isoWoche`: für jeden Tag `t` im zurückgegebenen Zeitraum gilt
 * `isoWoche(t) === kw`. Gebraucht von der Steuerungs-Brücke (Issue #28): der
 * Körperdaten-Streifen einer Steuerungs-Woche braucht genau ihre sieben Tage,
 * nicht die ganze Archiv-Historie.
 *
 * Wirft bei einem `kw`, das nicht dem Format `YYYY-Www` entspricht.
 */
export function wochenZeitraum(kw: string): { von: string; bis: string } {
  const match = KW_MUSTER.exec(kw);
  if (!istKalenderwoche(kw) || !match) {
    throw new Error(`Ungültiger Wochen-Key "${kw}": erwartet YYYY-Www, eine Woche, die es gibt.`);
  }

  const jahr = Number(match[1]);
  const woche = Number(match[2]);

  // Der 4. Januar liegt nach ISO 8601 immer in Woche 1 (er ist niemals mehr als
  // drei Tage vom Jahresanfang entfernt) — sein Montag ist der Ankerpunkt, von
  // dem aus jede weitere Woche in Sieben-Tage-Schritten folgt.
  const jan4 = new Date(Date.UTC(jahr, 0, 4));
  const seitMontag = (jan4.getUTCDay() + 6) % 7;
  const montag = new Date(jan4);
  montag.setUTCDate(jan4.getUTCDate() - seitMontag + (woche - 1) * 7);

  const sonntag = new Date(montag);
  sonntag.setUTCDate(montag.getUTCDate() + 6);

  return {
    von: montag.toISOString().slice(0, 10),
    bis: sonntag.toISOString().slice(0, 10),
  };
}

/** Der Tag `tage` Kalendertage nach `datum` (negativ: davor), auf UTC-Mitternacht. */
function versetzt(datum: string, tage: number): string {
  const d = new Date(`${datum}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + tage);
  return d.toISOString().slice(0, 10);
}

/**
 * Die sieben Tage der Woche `kw` als Liste, Montag zuerst — für die Woche des
 * Trainingsbuchs, die je Tag Soll und Ist nebeneinanderstellt (`steuerung/woche.ts`).
 */
export function wochenTage(kw: string): string[] {
  const { von } = wochenZeitraum(kw);
  return Array.from({ length: 7 }, (_, i) => versetzt(von, i));
}

/**
 * Der Tag `tage` Kalendertage vor `datum` — für Fristen des Trainingsbuchs, etwa
 * „seit mehr als 7 Tagen vorgeschlagen“ unter *Zu klären*.
 */
export function tageVor(datum: string, tage: number): string {
  return versetzt(datum, -tage);
}

/**
 * Alle Kalendertage von `von` bis `bis` (beide inklusive), aufsteigend — für Ausgaben,
 * die je Tag eines Zeitraums eine Zeile schreiben, auch für Tage ohne Daten.
 */
export function tageVonBis(von: string, bis: string): string[] {
  const tage: string[] = [];
  for (let d = von; d <= bis; d = versetzt(d, 1)) tage.push(d);
  return tage;
}

/** Der Wochentag von `datum` als Zahl, Montag = 0 bis Sonntag = 6 (ISO 8601). */
export function wochentagNr(datum: string): number {
  return (new Date(`${datum}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/**
 * Wie viele Wochen `bis` nach `von` liegt (beide `YYYY-Www`, negativ: davor) — für
 * „Woche n von m“ eines Blocks, auch über einen Jahreswechsel mit W53.
 */
export function wochenAbstand(von: string, bis: string): number {
  const tage = (Date.parse(wochenZeitraum(bis).von) - Date.parse(wochenZeitraum(von).von)) / 86_400_000;
  return Math.round(tage / 7);
}
