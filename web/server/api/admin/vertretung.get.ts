import { anzeigenameOder, getProfil } from '@shared/identitaet'
import { leseVertretung } from '@shared/vertretung'

/**
 * Die laufende *Vertretung* des Operators, für die Admin-Fläche und den Banner über
 * allen Seiten. Mit dem Anzeigenamen, weil beide ihn nennen; `null`, wenn keine läuft.
 *
 * Den Guard übernimmt server/middleware/admin.ts.
 */
export default defineEventHandler(async (event) => {
  const { userId, env } = await resolveEigenesKonto(event)

  const vertretung = await leseVertretung(env.SESSION_KV, userId)
  if (!vertretung) return { vertretung: null }

  const profil = await getProfil(env.SESSION_KV, vertretung.athlet)
  return {
    vertretung: { ...vertretung, anzeigename: anzeigenameOder(profil, vertretung.athlet) },
  }
})
