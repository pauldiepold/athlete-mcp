/**
 * Wörter für die Anzeige des Trainingsbuchs (Issue #92). Am Nutzer stehen Alltagswörter,
 * keine Modellbegriffe: „Vorschlag“ statt Status `vorgeschlagen`, „frühere Stände“
 * statt Fassungen. Was gilt (`aktiv`), trägt kein Etikett.
 *
 * Die Tabellen gehen über alle Status und Urheber der Registry: Kommt einer dazu, meldet
 * die Typprüfung die fehlende Zeile.
 */

import type { Status, Urheber } from '@shared/steuerung/arten'

export const STATUS_ETIKETT: Record<Status, { text: string, farbe: 'warning' | 'neutral' | 'error' } | null> = {
  aktiv: null,
  vorgeschlagen: { text: 'Vorschlag', farbe: 'warning' },
  erledigt: { text: 'erledigt', farbe: 'neutral' },
  verworfen: { text: 'verworfen', farbe: 'error' },
}

export const URHEBER_TEXT: Record<Urheber, string> = {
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
