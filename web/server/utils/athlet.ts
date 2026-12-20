import type { H3Event } from 'h3'
import { getProfil } from '@shared/identitaet'
import { leseVertretung } from '@shared/vertretung'
import { isOperator } from './isOperator'

/**
 * Wer fragt hier eigentlich? Der gemeinsame Kern der Mandantentrennung im Web-Target.
 *
 * Seit ADR-0007 kommt die Antwort aus der **Session**, nicht mehr aus einem Secret in
 * der URL: Ein Link ist keine Anmeldung mehr. Darauf setzen alle per-Athleten-Routes
 * auf — Steuerung (`resolveSteuerung`) wie Körperdaten (`resolveKoerperdaten`); ein
 * Ort für die Frage, weil eine falsche Antwort fremde Daten ausliefern würde.
 *
 * Ohne Session → 401, für jede Fläche dieselbe Semantik. Nicht 404 wie beim alten
 * View-Secret: „unbekanntes Secret" war eine Aussage über eine Ressource, „nicht
 * angemeldet" ist eine über den Aufrufer — und der Client soll daraufhin zur Anmeldung
 * schicken statt eine Fehlerseite zu zeigen.
 *
 * Während einer *Vertretung* antwortet sie mit dem vertretenen Athleten und nennt in
 * `vertreter` das eigene Konto: Der Operator sieht dann im Browser dasselbe, womit Claude
 * gerade arbeitet. Wer dabei nur lesen soll und wer gar nicht umschalten darf, sagen die
 * beiden Geschwister darunter.
 *
 * Die Bindings bleiben im Server und landen nie im Client-Bundle (ADR-0004).
 */
export async function resolveAthlet(
  event: H3Event,
): Promise<{ userId: string; env: Env; vertreter: string | null }> {
  const { userId, env, operator } = await angemeldet(event)
  const vertretung = operator ? await leseVertretung(env.SESSION_KV, userId) : null
  return { ...datenKonto(userId, operator, vertretung), env }
}

/**
 * Das eigene Konto für alles, was **schreibt**. Während einer *Vertretung* schreibt die
 * Weboberfläche nichts, weder ins eigene noch ins vertretene Konto: Sie zeigt dann die
 * Daten des anderen, und ein Speichern darunter träfe entweder das falsche Konto oder ein
 * fremdes, das der Athlet selbst pflegt. 409, weil der Zustand stört, nicht die Rolle.
 */
export async function resolveAthletZumSchreiben(
  event: H3Event,
): Promise<{ userId: string; env: Env }> {
  const { userId, env, vertreter } = await resolveAthlet(event)
  if (vertreter) {
    throw athletenFehler(409, 'Während einer Vertretung lässt sich hier nichts ändern. Beende sie unter Admin.')
  }
  return { userId, env }
}

/**
 * Das eigene Konto, auch während einer *Vertretung*. Nur für das, was an der **Identität**
 * hängt statt an Daten: die Freigabe eines Connectors. Ginge sie über `resolveAthlet`,
 * bekäme ein in Vertretung eingerichteter Connector einen Grant auf das vertretene
 * Konto — dauerhaft und ohne die drei Stunden, nach denen die Vertretung endet.
 */
export async function resolveEigenesKonto(
  event: H3Event,
): Promise<{ userId: string; env: Env }> {
  const { userId, env } = await angemeldet(event)
  return { userId, env }
}

/** Die Session samt Operator-Rolle, bei jedem Request neu gerechnet wie im Admin-Guard. */
async function angemeldet(event: H3Event): Promise<{ userId: string; env: Env; operator: boolean }> {
  const { user, secure } = await getUserSession(event)
  if (!user?.userId) {
    throw createError({ statusCode: 401, statusMessage: 'Nicht angemeldet' })
  }
  const operator = isOperator(secure?.provider, secure?.sub, useRuntimeConfig(event).operatorSubs)
  return { userId: user.userId, env: envOf(event), operator }
}

/** Eine laufende Vertretung am MCP-Endpunkt, mit den Namen, die Claude genannt bekommt. */
export interface McpVertretung {
  vertreter: string
  vertreterName: string
  athletName: string
}

/**
 * Dieselbe Frage für den MCP-Endpunkt — mit einer anderen Antwortquelle: dem
 * **Bearer-Token** aus dem eigenen Authorization Server (Issue #43). Vorher stand die
 * Identität im Pfad (`/{pathsecret}/mcp`); jetzt ist `/mcp` für alle dieselbe URL.
 *
 * Geprüft hat das Token bereits der OAuthProvider vor Nitro (`worker/index.ts`). Was
 * hier ankommt, sind die entschlüsselten Props des Grants — und die tragen
 * ausschließlich die `userId` (siehe `grantProps.ts`). Nitro reicht die
 * `ExecutionContext` des Workers unter `event.context.cloudflare.context` durch; genau
 * daran hat der Provider sie gehängt.
 *
 * Bewusst eine eigene Funktion neben `resolveAthlet` statt einer mit Flag: Session und
 * Token sind zwei verschiedene Ausweise, und ein vertauschtes Argument wäre eine
 * stille Rechteausweitung.
 *
 * Läuft für das Konto des Tokens eine *Vertretung*, antwortet sie mit dem vertretenen
 * Athleten. Die Operator-Rolle wird hier **nicht** nachgerechnet: Am Token hängt keine
 * Identität, nur die `userId`, und das Profil ist Anzeige-Material, kein Ausweis. Eine
 * Vertretung entsteht aber nur hinter dem Admin-Guard und endet nach drei Stunden; wer
 * die Rolle verliert, verliert sie am MCP-Endpunkt spätestens dann.
 *
 * 401 statt 404, wenn nichts Brauchbares ankommt. Der Fall ist praktisch unerreichbar
 * — ohne gültiges Token kommt der Request gar nicht bis hierher —, aber die Aussage
 * ist die richtige: Es fehlt ein Ausweis, nicht eine Ressource.
 */
export async function resolveMcpAthlet(
  event: H3Event,
): Promise<{ userId: string; env: Env; vertretung: McpVertretung | null }> {
  const kontext = event.context as {
    cloudflare?: { context?: { props?: unknown } }
  }

  const userId = userIdAusProps(kontext.cloudflare?.context?.props)
  if (!userId) {
    throw createError({ statusCode: 401, statusMessage: 'Kein gültiges Token' })
  }

  const env = envOf(event)
  const vertretung = await leseVertretung(env.SESSION_KV, userId)
  if (!vertretung) return { userId, env, vertretung: null }

  const [eigenes, vertreten] = await Promise.all([
    getProfil(env.SESSION_KV, userId),
    getProfil(env.SESSION_KV, vertretung.athlet),
  ])
  return {
    userId: vertretung.athlet,
    env,
    vertretung: {
      vertreter: userId,
      vertreterName: eigenes?.anzeigename.trim() || userId,
      athletName: vertreten?.anzeigename.trim() || vertretung.athlet,
    },
  }
}
