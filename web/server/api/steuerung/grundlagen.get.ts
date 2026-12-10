import { leseGrundlagen } from '@shared/steuerung/grundlagen'
import { listeWochen } from '@shared/steuerung/woche'

// Die Grundlagen des angemeldeten Athleten zur Anzeige (Issue #92): Einträge ohne Woche
// nach den Gruppen der Art-Registry, je mit früheren Ständen, dazu die alten Grundlagen
// und die Liste der Wochen für die Navigation. Nur lesend (ADR-0011). Ohne Session → 401.
export default defineEventHandler(async (event) => {
  const { userId, db } = await resolveSteuerung(event)

  const [grundlagen, wochen] = await Promise.all([
    leseGrundlagen(db, userId),
    listeWochen(db, userId),
  ])
  return { ...grundlagen, wochen }
})
