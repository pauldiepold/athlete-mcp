/**
 * Der Coach-Plan eines Zeitraums aus Final Surge — die **eine** Stelle, über die
 * `get_planned_workouts`, `get_upcoming_workouts` und die Woche (`get_week`, #96) ihn
 * holen. Bis #87 live; danach liest diese Stelle archive-first, und alle Aufrufer
 * bekommen das mit.
 */

import { formatWorkout } from '@shared/finalsurge/formatWorkout'
import type { PlannedWorkout } from '@shared/finalsurge/formatWorkout'
import { FinalSurgeClient, login } from '@shared/finalsurge/finalSurgeClient'
import { SessionCache } from '@shared/finalsurge/sessionCache'
import { beobachte, istVerbunden } from '@shared/verbindungen'

import type { McpKontext } from './mcpServer'

/**
 * Die Workouts von [start, end], oder `null`, wenn Final Surge nicht verbunden ist.
 * **Wirft**, wenn Final Surge nicht antwortet; der Aufrufer entscheidet, ob das ein
 * Fehler ist (Coach-Plan-Tools) oder ein Hinweis (Woche).
 *
 * `beobachte` ist der zweite Zustand aus Issue #44: Ob die hinterlegten Zugangsdaten
 * noch gelten, weiß man erst beim Benutzen — dieser Aufruf ist der Beweis in die eine
 * wie in die andere Richtung.
 */
export async function coachPlanZeitraum(
  { userId, kv }: Pick<McpKontext, 'userId' | 'kv'>,
  start: string,
  end: string,
): Promise<PlannedWorkout[] | null> {
  if (!(await istVerbunden(kv, userId, 'finalsurge'))) return null
  return beobachte(kv, userId, 'finalsurge', async () => {
    const cache = new SessionCache(kv, userId, login)
    const raw = await new FinalSurgeClient(cache).getWorkouts(start, end)
    return raw.map(formatWorkout)
  })
}
