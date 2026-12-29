/**
 * Reines Modul: wann läuft der **Personal API Key** eines Athleten ab, und ab wann
 * sagen wir es ihm (ADR-0004)?
 *
 * Garmin verrät das Ablaufdatum eines Keys nicht — weder beim Token-Tausch noch an
 * anderer Stelle. Der Athlet wählt die Laufzeit beim Anlegen in Garmin Connect selbst
 * aus, und dieselbe Auswahl trifft er beim Hinterlegen bei uns noch einmal. Daraus
 * rechnen wir. Liegt er dabei daneben, merkt es spätestens der Token-Tausch (401 →
 * Fehler-Marker); der Hinweis hier ist eine Erinnerung, keine Wahrheit über Garmin.
 *
 * Eigenes Modul statt Teil von `garminZugang`, weil es auch im Browser läuft: Die
 * Startseite rechnet den Ablauf-Hinweis aus demselben Datum wie die Tool-Antworten,
 * und sie soll dafür weder `fetch` noch den KV-Zugriff ins Client-Bundle ziehen.
 */

/** Die Laufzeiten, die Garmin beim Anlegen eines Keys anbietet — in Tagen. */
export const KEY_LAUFZEITEN = [30, 90, 180, 365] as const;

export type KeyLaufzeit = (typeof KEY_LAUFZEITEN)[number];

/**
 * Ab wie vielen Tagen vor Ablauf wir erinnern. Garmin mailt selbst etwa eine Woche
 * vorher; zwei Wochen geben Luft, falls diese Mail im Spam landet oder der Athlet
 * gerade unterwegs ist — ein abgelaufener Key heißt, dass das Archiv still aufhört
 * zu wachsen.
 */
export const ABLAUF_HINWEIS_TAGE = 14;

const TAG_MS = 24 * 60 * 60 * 1000;

/** Das Ablaufdatum eines jetzt hinterlegten Keys (ISO-Zeitstempel). */
export function berechneAblauf(laufzeit: KeyLaufzeit, jetzt: Date = new Date()): string {
  return new Date(jetzt.getTime() + laufzeit * TAG_MS).toISOString();
}

/** Ist der Key zum Zeitpunkt `jetzt` schon abgelaufen? Ein unlesbares Datum gilt als abgelaufen. */
export function istAbgelaufen(ablauf: string, jetzt: Date = new Date()): boolean {
  const ende = Date.parse(ablauf);
  return Number.isNaN(ende) || ende <= jetzt.getTime();
}

/**
 * Wie viele Tage der Key noch gilt, aufgerundet — „läuft in 1 Tag ab" heißt „vor
 * morgen um diese Zeit", nicht „heute". `0` oder weniger heißt abgelaufen.
 */
export function tageBisAblauf(ablauf: string, jetzt: Date = new Date()): number {
  const ende = Date.parse(ablauf);
  if (Number.isNaN(ende)) return 0;
  return Math.ceil((ende - jetzt.getTime()) / TAG_MS);
}

/**
 * Ist es Zeit für die Erinnerung? Nur für einen **noch gültigen** Key: Ein
 * abgelaufener ist kein Hinweis mehr, sondern eine unterbrochene Verbindung, und
 * die meldet die Oberfläche auf ihrem eigenen Weg.
 */
export function ablaufHinweisFaellig(ablauf: string, jetzt: Date = new Date()): boolean {
  if (istAbgelaufen(ablauf, jetzt)) return false;
  return tageBisAblauf(ablauf, jetzt) <= ABLAUF_HINWEIS_TAGE;
}

/** „2026-12-13T…" → „13.12.2026" — das Datum reicht, die Uhrzeit hilft niemandem. */
export function ablaufAlsDatum(ablauf: string): string {
  const [jahr, monat, tag] = ablauf.slice(0, 10).split("-");
  return `${tag}.${monat}.${jahr}`;
}

/*
 * Die Sätze über den Ablauf, an einer Stelle (Issue #79). Sie standen dreimal — im
 * Fehler-Marker, in den Garmin-Tools und im Hinweis auf der Startseite —, jedes Mal
 * mit eigener Tag/Tagen-Unterscheidung, und drifteten bereits auseinander. Hier stehen
 * nur die Satzteile über das Datum; wer spricht und an wen, bleibt beim Aufrufer.
 */

/** „am 13.12.2026 abgelaufen" — für einen Key, dessen Datum vorbei ist. */
export function keyAbgelaufenAm(ablauf: string): string {
  return `am ${ablaufAlsDatum(ablauf)} abgelaufen`;
}

/** „läuft am 13.12.2026 ab (in 14 Tagen)" — für den Ablauf-Hinweis. */
export function keyLaeuftAb(ablauf: string, jetzt: Date = new Date()): string {
  const tage = tageBisAblauf(ablauf, jetzt);
  return `läuft am ${ablaufAlsDatum(ablauf)} ab (in ${tage} ${tage === 1 ? "Tag" : "Tagen"})`;
}
