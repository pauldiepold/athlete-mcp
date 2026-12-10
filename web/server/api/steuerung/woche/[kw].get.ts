import { isValidKw } from '@shared/steuerung/steuerungStore'
import { leseWoche, listeWochen } from '@shared/steuerung/woche'

// Eine Woche des angemeldeten Athleten zur Anzeige (Issue #92), zusammengesetzt wie im
// Lese-Tool `get_week`: dasselbe `leseWoche` mit denselben Quellen für Ist und
// Coach-Plan (`wochenQuellen`), samt früheren Ständen der Einträge. Kein zweiter
// Lesepfad, nur die Darstellung liegt im Web. Dazu die Liste der Wochen für die
// Navigation. Ohne Session → 401; ungültiges kw-Format → 400.
export default defineEventHandler(async (event) => {
  const kw = getRouterParam(event, 'kw')!
  if (!isValidKw(kw)) {
    throw createError({ statusCode: 400, statusMessage: 'kw im ISO-Format YYYY-Www erforderlich' })
  }

  const { userId, db, env } = await resolveSteuerung(event)
  const quellen = wochenQuellen({
    userId,
    db,
    kv: env.SESSION_KV,
    bucket: env.ACTIVITY_BUCKET,
    origin: requestOrigin(event),
  })

  const [woche, wochen] = await Promise.all([
    leseWoche(db, userId, kw, { quellen, fassungen: true }),
    listeWochen(db, userId),
  ])
  return { woche, wochen }
})
