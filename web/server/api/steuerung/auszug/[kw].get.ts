import { isValidKw } from '@shared/steuerung/steuerungStore'

// Die Zeile über einer Woche für den Streifen der Startseite (Issue #28, seit #92 auch
// für Wochen aus Einträgen). Nur das Trainingsbuch, kein Garmin und kein Final Surge:
// Die Startseite lädt nach dem Login als erstes, ein Read-Through wäre hier zu teuer.
export default defineEventHandler(async (event) => {
  const kw = getRouterParam(event, 'kw')!
  if (!isValidKw(kw)) {
    throw createError({ statusCode: 400, statusMessage: 'kw im ISO-Format YYYY-Www erforderlich' })
  }

  const { userId, db } = await resolveSteuerung(event)
  return { auszug: (await wochenZeilen(db, userId, [kw])).get(kw) ?? '' }
})
