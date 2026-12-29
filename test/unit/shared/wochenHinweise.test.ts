import { describe, expect, it } from 'vitest'
import { wochenHinweiseFuerAthleten } from '~~/shared/wochenHinweise'

const TOOL_NAME = /\b(get|save|list)_[a-z_]+/

describe('wochenHinweiseFuerAthleten', () => {
  it('zeigt nichts, wenn nichts ausgefallen ist', () => {
    expect(wochenHinweiseFuerAthleten({ hinweise: [], coachPlan: { lage: 'da' } })).toEqual([])
    expect(wochenHinweiseFuerAthleten({ hinweise: [], coachPlan: { lage: 'leer' } })).toEqual([])
    expect(wochenHinweiseFuerAthleten({ hinweise: [], coachPlan: { lage: 'nicht-verbunden' } })).toEqual([])
  })

  it('sagt bei einem Final-Surge-Ausfall in einem Satz ohne Tool-Namen, dass der Coach-Plan fehlt', () => {
    const [satz, ...rest] = wochenHinweiseFuerAthleten({ hinweise: [], coachPlan: { lage: 'ausgefallen' } })

    expect(rest).toEqual([])
    expect(satz).toContain('Coach-Plan')
    expect(satz).not.toMatch(TOOL_NAME)
  })

  it('ersetzt die Hinweise für Claude durch einen Satz, der sich an den Athleten richtet', () => {
    const fuerClaude = [
      'Garmin hat nicht rechtzeitig geantwortet. Aktivitäten und Körperdaten kommen aus dem Archiv. Später noch einmal lesen.',
      '3 Tage noch nicht geholt. Sag dem Athleten, dass er in einer Stunde noch einmal fragen kann; get_week jetzt erneut aufzurufen bringt nichts.',
    ]

    const hinweise = wochenHinweiseFuerAthleten({ hinweise: fuerClaude, coachPlan: { lage: 'da' } })

    expect(hinweise).toHaveLength(1)
    expect(hinweise[0]).toContain('Garmin')
    expect(hinweise[0]).not.toMatch(TOOL_NAME)
    expect(hinweise[0]).not.toContain('Athlet')
  })

  it('zeigt beide Sätze, wenn Garmin und Final Surge ausfallen', () => {
    const hinweise = wochenHinweiseFuerAthleten({ hinweise: ['x'], coachPlan: { lage: 'ausgefallen' } })

    expect(hinweise).toHaveLength(2)
  })
})
