import { GarminKeyUngueltig, tauscheToken } from '#shared/garmin/garminZugang'
import { berechneAblauf, KEY_LAUFZEITEN } from '#shared/garmin/keyAblauf'
import type { KeyLaufzeit } from '#shared/garmin/keyAblauf'
import { speichereGarmin } from '#shared/verbindungen'
import { z } from 'zod'

/**
 * Der Athlet hinterlegt seinen **Personal API Key** für Garmin (ADR-0004) — ersetzt
 * den SSO-Login samt Zwei-Faktor-Abfrage.
 *
 * **Erst prüfen, dann speichern**, wie bei Final Surge: Der Key wird einmal gegen ein
 * Token getauscht. Nimmt Garmin ihn nicht an, landet er nicht im KV — ein halb
 * kopierter Key fällt so im Formular auf und nicht Tage später an einem leeren
 * Archiv. Das getauschte Token wird gleich mitgespeichert; die Erstbefüllung direkt
 * danach braucht dann keinen zweiten Tausch.
 *
 * Die **Laufzeit** wählt der Athlet hier noch einmal aus, weil Garmin das Ablaufdatum
 * eines Keys nicht verrät. Daraus rechnen wir das Datum, vor dem wir
 * `ABLAUF_HINWEIS_TAGE` lang erinnern.
 *
 * Der Key liegt danach im Klartext im KV — wie die Final-Surge-Zugangsdaten
 * (Issue #35). Anders als ein Passwort taugt er nur zum Lesen und läuft von selbst ab.
 */
const KOERPER = z.object({
  key: z.string().trim().min(1).max(2000),
  laufzeit: z.coerce
    .number()
    .refine((n): n is KeyLaufzeit => (KEY_LAUFZEITEN as readonly number[]).includes(n)),
})

export default defineEventHandler(async (event) => {
  const { userId, env } = await resolveAthletZumSchreiben(event)

  const eingabe = KOERPER.safeParse(await readBody(event))
  if (!eingabe.success) {
    throw athletenFehler(400, 'Bitte füge deinen Key ein und wähle seine Laufzeit.')
  }

  let token
  try {
    token = await tauscheToken(eingabe.data.key)
  }
  catch (err) {
    // Die rohe Meldung bleibt im Log. Der Athlet bekommt den Satz, der zu seiner Lage
    // passt: „prüf deinen Key" auf eine Störung bei Garmin zu antworten, schickt ihn
    // auf die Suche nach einem Fehler, den er nicht hat.
    console.error('Garmin-Key beim Hinterlegen nicht getauscht:', err)
    throw athletenFehler(
      400,
      err instanceof GarminKeyUngueltig
        ? 'Garmin hat diesen Key nicht angenommen. Prüf, ob du ihn vollständig kopiert '
        + 'hast — und ob er in Garmin Connect noch aktiv ist.'
        : 'Garmin war gerade nicht erreichbar. Bitte versuch es gleich noch einmal.',
    )
  }

  await speichereGarmin(env.SESSION_KV, userId, {
    key: eingabe.data.key,
    ablauf: berechneAblauf(eingabe.data.laufzeit),
    ...token,
  })

  // Ab hier steht die Verbindung — und das Dashboard wäre bis zum nächsten Cron-Lauf um
  // 5 Uhr leer. Die Erstbefüllung holt ein Jahr über die Queue nach, die neuesten
  // Monate zuerst (Issues #48, #78); die Antwort dieses Formulars wartet nicht darauf.
  //
  // Ein Fehler beim Anstoßen darf nicht als „Verbinden fehlgeschlagen" ankommen: Der
  // Key ist schon gespeichert, und das Wiederholen ist ein Knopf weiter unten.
  try {
    await stosseErstbefuellungAn(userId, env)
  }
  catch (err) {
    console.error(`Erstbefüllung ${userId} nicht angestoßen:`, err)
  }

  return { ok: true }
})
