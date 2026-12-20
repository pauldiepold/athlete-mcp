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
