import { istVerbunden } from '#shared/verbindungen'

/**
 * Die **Erstbefüllung** von Hand auslösen (Issue #48, seit #78 über die Queue) — der
 * Knopf des Athleten.
 *
 * Kein Reparatur-Sonderweg, sondern der reguläre Weg, ein Jahr nachzuholen: für
 * Bestandsathleten, deren Körperdaten der Cron längst gefüllt hat, denen aber die
 * Aktivitäten fehlen, und als Fortsetzung eines abgebrochenen Laufs. Derselbe
 * Mechanismus wie nach dem Verbinden, angestoßen von derselben Stelle.
 *
 * Antwortet sofort; den Fortschritt liest die Oberfläche über
 * `GET /api/koerperdaten/stand`. Läuft schon einer, passiert nichts — das entscheidet
 * `starteErstbefuellung` im Garmin-Kontext, nicht diese Route. Ein doppelter Klick
 * schadet auch sonst nicht: Was im Archiv steht, wird nie noch einmal geholt.
 *
 * Ohne Garmin-Verbindung gibt es nichts zu holen: 400 statt eines Laufs, der bloß am
 * fehlenden Key scheitert.
 */
export default defineEventHandler(async (event) => {
  const { userId, env } = await resolveAthletZumSchreiben(event)

  if (!(await istVerbunden(env.SESSION_KV, userId, 'garmin'))) {
    throw athletenFehler(
      400,
      'Verbinde zuerst Garmin, dann können wir deine Daten holen.',
    )
  }

  try {
    return { lauf: await stosseErstbefuellungAn(userId, env) }
  }
  catch (err) {
    console.error(`Erstbefüllung ${userId} nicht angestoßen:`, err)
    throw athletenFehler(
      503,
      'Das Holen ließ sich gerade nicht anstoßen. Bitte versuch es gleich noch einmal.',
    )
  }
})
