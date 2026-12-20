/**
 * Zahlen in Texten für Claude und den Athleten, deutsch geschrieben: Komma vor den
 * Nachkommastellen, Punkt zwischen den Tausendern (`34,3 km`, `20.000 Zeichen`). Die
 * eine Stelle dafür, damit Markdown-Ausgaben nicht hier „34.34“ und dort „34,3“ schreiben.
 *
 * Nur für Text. JSON-Antworten (`get_activities`, `details` von `get_body_metrics`) und
 * die Kopfzeile des Lieferformats, die in den Formaten des Schreib-Tools steht, bleiben
 * bei Zahlen mit Punkt.
 *
 * Von Hand statt über `Intl`: Das Ergebnis hängt so an keiner ICU-Version, und Tests wie
 * Worker schreiben dieselbe Zeichenfolge.
 */

/**
 * Eine Zahl deutsch geschrieben. Mit `stellen` auf genau so viele Nachkommastellen
 * gerundet, ohne so genau, wie der Wert ist.
 */
export function zahl(wert: number, stellen?: number): string {
  const text = stellen === undefined ? String(wert) : wert.toFixed(stellen);
  const [ganz, nachkomma] = text.split(".");
  const vorzeichen = ganz!.startsWith("-") ? "-" : "";
  const gruppiert = ganz!.replace("-", "").replace(/\B(?=(\d{3})+$)/g, ".");
  return `${vorzeichen}${gruppiert}${nachkomma ? `,${nachkomma}` : ""}`;
}

/** Kilometer mit einer Nachkommastelle: `34,3 km`. */
export function kmText(km: number): string {
  return `${zahl(km, 1)} km`;
}

/**
 * Sekunden als Dauer: `H:MM:SS`, unter einer Stunde `M:SS`. Mit `stundenImmer` auch dort
 * `0:MM:SS`, wie `get_training_volume` es in seiner JSON-Antwort schreibt. `null` bleibt
 * `null`. Erst auf ganze Sekunden gerundet, dann zerlegt: 59,6 s sind `1:00`, nicht `0:60`.
 */
export function dauer(sekunden: number, optionen?: { stundenImmer?: boolean }): string;
export function dauer(sekunden: number | null, optionen?: { stundenImmer?: boolean }): string | null;
export function dauer(sekunden: number | null, { stundenImmer = false } = {}): string | null {
  if (sekunden === null) return null;
  const s = Math.round(sekunden);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h > 0 || stundenImmer ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}
