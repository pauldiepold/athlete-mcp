import { AktivitaetArchive } from '@shared/garmin/aktivitaetArchive'
import type { ErstbefuellungArchive, ErstbefuellungLauf, ErstbefuellungNachricht } from '@shared/garmin/erstbefuellung'
import { starteErstbefuellung } from '@shared/garmin/erstbefuellung'
import { KoerperdatenArchive } from '@shared/garmin/koerperdatenArchive'
import { heuteInBerlin } from '@shared/zeitzone'

/** Beide Archive der Erstbefüllung über den Bindings dieser Umgebung. */
export function erstbefuellungsArchive(env: Env) {
  return {
    koerperdaten: new KoerperdatenArchive(env.ATHLETE_DB),
    aktivitaeten: new AktivitaetArchive(env.ATHLETE_DB, env.ACTIVITY_BUCKET),
  } satisfies ErstbefuellungArchive
}

/**
 * Der Adapter, der die **Erstbefüllung** aus einem Request heraus anstößt (Issue #48,
 * seit Issue #78 über die Queue).
 *
 * Reiner Adapter: Was eingereiht wird und ob schon ein Lauf läuft, entscheidet
 * `starteErstbefuellung` im Garmin-Kontext; hier werden nur Bindings und „heute"
 * hereingereicht. Geholt wird im Consumer der Queue (`worker/index.ts`), nicht mehr im
 * `waitUntil` dieses Requests — der Request reiht nur ein und antwortet sofort.
 *
 * Der zurückgegebene Zustand ist der **nach** dem Anstoßen: `laeuft` in jedem Fall, in
 * dem etwas läuft — der eigene neue Lauf oder der schon laufende. `null` heißt, dass
 * nichts fehlte und deshalb nichts angestoßen wurde.
 *
 * **Wirft** bei jedem Fehler (Archiv nicht lesbar, Queue nicht erreichbar). Wer den
 * Fehler schluckt, entscheidet der Aufrufer: Das Hinterlegen des Keys tut es, der Knopf
 * zeigt ihn.
 */
export async function stosseErstbefuellungAn(
  userId: string,
  env: Env,
): Promise<ErstbefuellungLauf | null> {
  return starteErstbefuellung({
    kv: env.SESSION_KV,
    queue: env.ERSTBEFUELLUNG_QUEUE as Queue<ErstbefuellungNachricht>,
    archive: erstbefuellungsArchive(env),
    userId,
    heute: heuteInBerlin(),
  })
}
