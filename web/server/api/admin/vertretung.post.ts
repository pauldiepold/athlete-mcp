import { starteVertretung } from '@shared/vertretung'
import { z } from 'zod'

const KOERPER = z.object({ userId: z.string().trim().min(1).max(64) })

const MELDUNG = {
  selbst: 'Das eigene Konto lässt sich nicht vertreten.',
  unbekannt: 'Dieses Konto gibt es nicht.',
} as const

/**
 * Startet eine *Vertretung* und ersetzt eine laufende (Glossar *Vertretung*). Ab dann
 * liefern Claude und die Weboberfläche des Operators die Daten des gewählten Athleten,
 * drei Stunden lang oder bis zum Beenden.
 *
 * Der Guard in server/middleware/admin.ts ist hier die eigentliche Tür: Eine Vertretung
 * entsteht nur über diesen Endpunkt.
 */
export default defineEventHandler(async (event) => {
  const { userId, env } = await resolveEigenesKonto(event)

  const eingabe = KOERPER.safeParse(await readBody(event))
  if (!eingabe.success) {
    throw athletenFehler(400, 'Welches Konto vertreten werden soll, fehlt')
  }

  const ergebnis = await starteVertretung(env.SESSION_KV, userId, eingabe.data.userId)
  if ('fehler' in ergebnis) {
    throw athletenFehler(400, MELDUNG[ergebnis.fehler])
  }
  return ergebnis
})
