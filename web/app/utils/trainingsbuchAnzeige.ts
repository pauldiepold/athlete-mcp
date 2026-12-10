/**
 * Wörter für die Anzeige des Trainingsbuchs (Issue #92). Am Nutzer stehen Alltagswörter,
 * keine Modellbegriffe: „Vorschlag“ statt Status `vorgeschlagen`, „frühere Stände“
 * statt Fassungen. Was gilt (`aktiv`), trägt kein Etikett.
 */

export const STATUS_ETIKETT: Record<string, { text: string, farbe: 'warning' | 'neutral' | 'error' } | undefined> = {
  vorgeschlagen: { text: 'Vorschlag', farbe: 'warning' },
  erledigt: { text: 'erledigt', farbe: 'neutral' },
  verworfen: { text: 'verworfen', farbe: 'error' },
}

export const URHEBER_TEXT: Record<string, string> = {
  athlet: 'von dir',
  coach: 'vom Coach',
  claude: 'von Claude',
  dritte: 'von Dritten',
}

/** `YYYY-MM-DD…` als `TT.MM.JJJJ`. */
export function datumDeutsch(iso: string): string {
  const [j, m, t] = iso.slice(0, 10).split('-')
  return `${t}.${m}.${j}`
}

/** Sekunden als `H:MM:SS` bzw. `M:SS`. */
export function dauerText(sekunden: number | null): string | null {
  if (sekunden === null) return null
  const s = Math.round(sekunden)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}

/** Kilometer mit Komma, eine Nachkommastelle. */
export function kmText(km: number): string {
  return `${km.toFixed(1).replace('.', ',')} km`
}
