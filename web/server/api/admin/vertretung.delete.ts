import { beendeVertretung } from '@shared/vertretung'

/** Beendet die *Vertretung* des Operators; ohne laufende ändert das nichts. */
export default defineEventHandler(async (event) => {
  const { userId, env } = await resolveEigenesKonto(event)
  await beendeVertretung(env.SESSION_KV, userId)
  return { vertretung: null }
})
