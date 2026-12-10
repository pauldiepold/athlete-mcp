import type { H3Event } from 'h3'
import { wochenkoepfe } from '@shared/steuerung/grundlagen'
import { SteuerungStore } from '@shared/steuerung/steuerungStore'
import { wochenAuszug } from '#shared/wochenAuszug'

// Gemeinsame Zugriffs-Sequenz der Trainingsbuch-Routes: Athlet über die Session
// auflösen (resolveAthlet — dieselbe Auflösung wie die Körperdaten-Routes, Issue #24).
// Ohne Session → 401. Seit #92 lesen diese Routes nur noch; geschrieben wird das
// Trainingsbuch allein von Claude über den Connector (ADR-0011).
export async function resolveSteuerung(event: H3Event): Promise<{ userId: string, db: D1Database, env: Env }> {
  const { userId, env } = await resolveAthlet(event)
  return { userId, db: env.ATHLETE_DB, env }
}

/**
 * Die Zeile über einer Woche (Startseite, Körperdaten-Wochenliste): der Titel des
 * Wochenkopfs, sonst die erste Zeile des alten Markdowns, sonst leer. Liest die
 * Wochenköpfe einmal für alle gefragten Wochen.
 */
export async function wochenZeilen(db: D1Database, userId: string, kws: string[]): Promise<Map<string, string>> {
  const koepfe = await wochenkoepfe(db, userId)
  const legacy = new SteuerungStore(db)
  const zeilen = await Promise.all(kws.map(async kw =>
    [kw, koepfe.get(kw) ?? wochenAuszug(await legacy.getWoche(userId, kw))] as const))
  return new Map(zeilen)
}
