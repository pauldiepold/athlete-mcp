/**
 * Die Datumseingaben der Zeitraum-Tools (Issue #81): das Schema eines einzelnen Datums
 * und die Prüfung des Zeitraums, bevor ein Tool überhaupt bei Garmin nachfragt.
 *
 * Neben `mcpServer.ts` statt darin, damit die Registrierung nur Schema und Aufruf
 * nennt. Die Fachlichkeit — was ein Datum ist, wie weit ein Aufruf reicht — steht in
 * `@shared/kalenderdatum` und `@shared/garmin/zeitraumGrenze`; hier wird daraus ein
 * Zod-Schema und eine Tool-Antwort samt der Sätze an Claude.
 */

import { z } from 'zod'

import { addDays } from '@shared/garmin/koerperdatenNachlauf'
import { begrenzeZeitraum } from '@shared/garmin/zeitraumGrenze'
import { DATUM_MUSTER, istKalenderdatum } from '@shared/kalenderdatum'

/**
 * Ein Datum `YYYY-MM-DD`, das es im Kalender gibt — analog zu `KW_SCHEMA`. Das Muster
 * steht im JSON-Schema und damit vor Claude; die Kalenderprüfung fängt einen 31.11.,
 * den `Date` sonst still zum 1.12. machte.
 */
export const DATUM_SCHEMA = z
  .string()
  .regex(DATUM_MUSTER, 'Datum im Format YYYY-MM-DD, z. B. 2026-03-02')
  .refine(istKalenderdatum, 'Dieses Datum gibt es im Kalender nicht')

type TextAntwort = { content: { type: 'text', text: string }[] }

/**
 * Prüft [start, end] und ruft `antwort` mit dem tatsächlich abgefragten Zeitraum.
 * Ohne Höchstspanne (`Infinity`) bleibt nur die Prüfung der Reihenfolge.
 *
 * Gekappt wird mit Hinweis als erstem Block, **ohne** `isError`: Claude bekommt Daten
 * und erfährt, dass sie nicht den ganzen Wunsch abdecken. Ein vertauschter Zeitraum
 * dagegen ist eine falsche Eingabe wie ein ungültiges Datum — dann `isError`, damit
 * Claude den Aufruf korrigiert, statt eine leere Liste zu deuten.
 */
export async function imZeitraum<T extends TextAntwort>(
  start: string,
  end: string,
  hoechstTage: number,
  antwort: (start: string, end: string) => Promise<T>,
): Promise<T | (TextAntwort & { isError: true })> {
  const zeitraum = begrenzeZeitraum(start, end, hoechstTage)
  if (zeitraum.vertauscht) {
    return {
      content: [{
        type: 'text',
        text: `Das Startdatum ${start} liegt nach dem Enddatum ${end}. `
          + 'Bitte mit start_date vor oder gleich end_date erneut abrufen.',
      }],
      isError: true,
    }
  }
  const ergebnis = await antwort(zeitraum.start, zeitraum.end)
  if (!zeitraum.gekappt) return ergebnis
  const hinweis = `Angefragt war ${start} bis ${end}; dieses Tool liefert je Aufruf höchstens `
    + `${hoechstTage} Tage. Unten steht deshalb nur ${zeitraum.start} bis ${end}. `
    + `Für die Zeit davor einen weiteren Abruf mit Enddatum vor ${zeitraum.start} stellen.`
  return { ...ergebnis, content: [{ type: 'text', text: hinweis }, ...ergebnis.content] }
}

/**
 * Der Zeitraum von `get_planned_workouts`, wenn Claude eine Seite weglässt: ohne Angabe
 * heute und die sechs Tage danach, sonst ergänzt die fehlende Seite die gegebene um
 * eine Woche. So erzeugt ein bloßes Enddatum nie einen Start, den Claude nicht gesetzt
 * hat und der dann hinter dem Ende läge.
 */
export function planZeitraum(start: string | undefined, end: string | undefined, heute: string): { start: string, end: string } {
  if (start && end) return { start, end }
  if (end) return { start: addDays(end, -6), end }
  const von = start ?? heute
  return { start: von, end: addDays(von, 6) }
}
