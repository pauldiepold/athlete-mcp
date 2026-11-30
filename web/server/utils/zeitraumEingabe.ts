/**
 * Die Datumseingaben der Zeitraum-Tools (Issue #81): das Schema eines einzelnen Datums
 * und die Prüfung des Zeitraums, bevor ein Tool überhaupt bei Garmin nachfragt.
 *
 * Neben `mcpServer.ts` statt darin, damit die Registrierung nur Schema und Aufruf
 * nennt. Die Fachlichkeit — was ein Datum ist, wie weit ein Aufruf reicht — steht in
 * `@shared/garmin/zeitraumGrenze`; hier wird daraus ein Zod-Schema und eine
 * Tool-Antwort.
 */

import { z } from 'zod'

import { begrenzeZeitraum, istKalenderdatum } from '@shared/garmin/zeitraumGrenze'

/**
 * Ein Datum `YYYY-MM-DD`, das es im Kalender gibt — analog zu `KW_SCHEMA`. Das Muster
 * steht im JSON-Schema und damit vor Claude; die Kalenderprüfung fängt einen 31.11.,
 * den `Date` sonst still zum 1.12. machte.
 */
export const DATUM_SCHEMA = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format YYYY-MM-DD, z. B. 2026-03-02')
  .refine(istKalenderdatum, 'Dieses Datum gibt es im Kalender nicht')

type TextAntwort = { content: { type: 'text', text: string }[] }

/**
 * Prüft [start, end] und ruft `antwort` mit dem tatsächlich abgefragten Zeitraum.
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
  if ('fehler' in zeitraum) {
    return { content: [{ type: 'text', text: zeitraum.fehler }], isError: true }
  }
  const ergebnis = await antwort(zeitraum.start, zeitraum.end)
  if (!zeitraum.hinweis) return ergebnis
  return { ...ergebnis, content: [{ type: 'text', text: zeitraum.hinweis }, ...ergebnis.content] }
}
