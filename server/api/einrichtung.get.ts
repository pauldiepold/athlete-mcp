import { SteuerungStore } from '#shared/steuerung/steuerungStore'
import { Trainingsbuch } from '#shared/steuerung/trainingsbuch'

/**
 * Was die Einrichtung (Issue #52) über die beiden Schritte weiß, die nicht aus den
 * Verbindungen kommen — plus die MCP-URL, die der Athlet kopiert.
 *
 * Die Verbindungen stehen bewusst **nicht** mit drin: Sie kommen aus
 * `/api/verbindungen`, dem einen Endpunkt, den sich Einstellungen und
 * Dashboard-Hinweis teilen (Issue #44). Sie hier zu wiederholen, hieße zwei Quellen
 * für denselben Zustand — und genau die widersprechen sich in dem Moment, in dem
 * jemand gerade verbunden hat und hinschaut.
 *
 * Beides ist **abgeleitet**: der Connector aus den Grants, das Onboarding aus den
 * vorhandenen Grundlagen. Es gibt kein Flag, das der Athlet quittiert. Seit #90 schreibt
 * der Einstieg Einträge statt Markdown; erledigt ist er deshalb, wenn es alte Grundlagen
 * **oder** mindestens einen nicht verworfenen Eintrag ohne Woche gibt.
 *
 * Die MCP-URL kommt aus der Origin dieses Requests, nicht aus Konfiguration: Seit
 * ADR-0007 liegen Weboberfläche und `/mcp` auf derselben Origin, und Staging und prod
 * sollen sich nicht in einer Umgebungsvariablen unterscheiden, die man vergessen kann.
 */
export default defineEventHandler(async (event) => {
  const { userId, env } = await resolveAthlet(event)
  const store = new SteuerungStore(env.ATHLETE_DB)
  const buch = new Trainingsbuch(env.ATHLETE_DB, userId)

  const [connector, plan, eintraege] = await Promise.all([
    hatConnector(event, userId),
    store.getPlan(userId),
    buch.hatGrundlagen(),
  ])

  return {
    connector,
    steuerungsplan: plan.trim().length > 0 || eintraege,
    mcpUrl: `${requestOrigin(event)}/mcp`,
  }
})
