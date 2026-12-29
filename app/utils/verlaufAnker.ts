/**
 * Die Anker der ausführlichen Verläufe — die Sprungziele, zu denen ein Klick auf eine
 * Kachel der Kachelzeile führt.
 *
 * An einer Stelle, weil zwei Komponenten dieselben Zeichenketten kennen müssen: die
 * Charts (KoerperdatenVerlaeufe) setzen die `id`, die Kacheln (KoerperdatenKacheln)
 * zeigen darauf. Abgeschrieben wäre ein Tippfehler ein Klick, der nichts tut — ohne
 * Fehler, ohne Hinweis.
 *
 * Die Zuordnung ist nicht eins zu eins: „Schlaf" und „Schlafscore" sind zwei
 * Kacheln, aber ein Verlauf (Dauer und Score stehen dort gegeneinander). Deshalb ein
 * eigener Schlüsselsatz statt der Marker-Namen aus den Serien.
 */
export const VERLAUF_ANKER = {
  index: 'verlauf-index',
  hrv: 'verlauf-hrv',
  vo2max: 'verlauf-vo2max',
  schlaf: 'verlauf-schlaf',
  ruhepuls: 'verlauf-ruhepuls',
  bodyBattery: 'verlauf-body-battery',
} as const
