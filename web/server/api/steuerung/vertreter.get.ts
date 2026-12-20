import { anzeigenameOder, getProfil } from '@shared/identitaet'
import { TrainingsbuchStore } from '@shared/steuerung/trainingsbuchStore'

/**
 * Die Namen derer, die in diesem Trainingsbuch je in *Vertretung* geschrieben haben, als
 * `userId → Anzeigename`. Die Fassungen tragen nur die `userId`; den Namen liest die
 * Anzeige live aus dem Profil, wie überall sonst auch.
 */
export default defineEventHandler(async (event) => {
  const { userId, db, env } = await resolveSteuerung(event)

  const ids = await new TrainingsbuchStore(db).vertreter(userId)
  const namen = await Promise.all(ids.map(async id =>
    [id, anzeigenameOder(await getProfil(env.SESSION_KV, id), id)] as const))
  return { vertreter: Object.fromEntries(namen) as Record<string, string> }
})
