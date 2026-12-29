/**
 * Die Hinweise der Wochenseite im Browser (Issue #120). `Woche.hinweise` und der Satz
 * zum Coach-Plan sind für **Claude** geschrieben: Sie nennen Tool-Namen
 * („get_planned_workouts später noch einmal versuchen“) und tragen Anweisungen, was
 * Claude dem Athleten sagen soll. Im Browser stünden sie wörtlich vor dem Athleten.
 * Hier steht deshalb die Fassung für ihn — dieselbe Lage, andere Worte, ohne
 * Tool-Namen und ohne Wörter des Datenmodells.
 */

export interface WochenAusfaelle {
  /** Die Hinweise der Woche, für Claude geschrieben. */
  hinweise: string[]
  coachPlan: { lage: 'da' | 'leer' | 'nicht-verbunden' | 'ausgefallen' }
}

export function wochenHinweiseFuerAthleten({ hinweise, coachPlan }: WochenAusfaelle): string[] {
  const saetze: string[] = []
  if (hinweise.length > 0) {
    saetze.push(
      'Von Garmin fehlen gerade Daten: Garmin hat nicht rechtzeitig geantwortet oder die Woche ist noch '
      + 'nicht vollständig geholt. Was fehlt, kommt nach — schau in einer Stunde noch einmal rein.',
    )
  }
  if (coachPlan.lage === 'ausgefallen') {
    saetze.push(
      'Der Coach-Plan fehlt gerade, weil Final Surge nicht geantwortet hat. Der Rest der Woche ist '
      + 'vollständig; versuch es später noch einmal.',
    )
  }
  return saetze
}
