import type { ErstbefuellungLauf, ErstbefuellungNachricht, NachladenErgebnis } from '@shared/garmin/erstbefuellung'
import { erstbefuellungQueue, erstbefuellungsArchive, starteErstbefuellung, starteNachladen } from '@shared/garmin/erstbefuellung'
import { heuteInBerlin } from '@shared/zeitzone'

/**
 * Die beiden Adapter, die die **Erstbefüllung** aus einem Request heraus anstoßen
 * (Issue #48, seit Issue #78 über die Queue): `stosseErstbefuellungAn` für die
 * Weboberfläche (Knopf, Hinterlegen des Keys) und `stosseNachladenAn` für den Lesepfad
 * der Garmin-Tools (Issue #113). Beide reichen nur Bindings und „heute" hinein; die
 * Fachlichkeit und die gemeinsame Sperre liegen im Garmin-Kontext.
 *
 * `stosseErstbefuellungAn` im Einzelnen:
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
    queue: erstbefuellungQueue(env),
    archive: erstbefuellungsArchive(env.ATHLETE_DB, env.ACTIVITY_BUCKET),
    userId,
    heute: heuteInBerlin(),
  })
}

/**
 * Was der Lesepfad für das Nachladen mitbringt: die Bindings des Tool-Aufrufs, „heute"
 * und die Uhr nach dem Kontext (Tests stellen sie).
 */
export interface NachladenKontext {
  userId: string
  kv: KVNamespace
  db: D1Database
  bucket: R2Bucket
  /** Fehlt sie (Umgebung ohne Queue), wird nichts angestoßen. */
  queue?: Queue<ErstbefuellungNachricht>
  /** Heute in der Zeitzone des Athleten, YYYY-MM-DD. */
  heute: string
  jetzt: Date
}

/**
 * Stößt das Nachladen der offenen Tage an (Issue #113): Liegen sie im Fenster der
 * Erstbefüllung, holt die Queue sie im Hintergrund. **Schluckt jeden Fehler** — die
 * Daten sind gelesen, und eine Queue, die gerade nicht antwortet, darf die Antwort
 * nicht zum Fehler machen; sie sagt dann das bisherige „noch einmal abrufen".
 */
export async function stosseNachladenAn(
  { userId, kv, db, bucket, queue, heute, jetzt }: NachladenKontext,
  offeneTage: string[],
): Promise<NachladenErgebnis> {
  if (offeneTage.length === 0 || !queue) return 'nichts'
  try {
    return await starteNachladen({
      kv,
      queue,
      archive: erstbefuellungsArchive(db, bucket),
      userId,
      heute,
      jetzt,
      offeneTage,
    })
  }
  catch (err) {
    console.error(`Nachladen ${userId} nicht angestoßen:`, err)
    return 'nichts'
  }
}
