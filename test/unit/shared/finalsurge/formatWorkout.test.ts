import { describe, it, expect } from 'vitest'
import { formatWorkout, coachPlanAus, type RawWorkout } from '~~/shared/finalsurge/formatWorkout'

import quality from '../../../fixtures/quality-subthreshold.json'
import restDay from '../../../fixtures/rest-day.json'
import raceTermin from '../../../fixtures/race-termin.json'
import raceFlag from '../../../fixtures/race-flag.json'
import easyRegen from '../../../fixtures/easy-regen.json'
import uebernommenerLauf from '../../../fixtures/uebernommener-lauf.json'
import coachEinheitAbsolviert from '../../../fixtures/coach-einheit-absolviert.json'

describe('formatWorkout', () => {
  it('mappt ein Qualitätstraining auf die Plan-Felder', () => {
    const result = formatWorkout(quality as RawWorkout)

    expect(result).toEqual({
      date: '2026-05-08',
      name: 'Subthreshold + Speedwork',
      description:
        '15min Einlaufen + \n\n3x2k Subthreshhold with 75s rest + 8x300m in 5k Pace \n\n15min auslaufen\n\nSubthreshold: ca. 92% von LT2 Pace',
      sport: 'Laufen',
      focus: 'Subthreshold',
      rest_day: false,
      is_race: false,
    })
  })

  it('markiert einen Ruhetag und ersetzt fehlenden Titel durch leeren String', () => {
    const result = formatWorkout(restDay as RawWorkout)

    expect(result.sport).toBe('Ruhetag')
    expect(result.rest_day).toBe(true)
    expect(result.name).toBe('')
    expect(result.focus).toBeNull()
  })

  it('erkennt einen Wettkampf am Fokus \'Termin\', auch ohne is_race-Flag', () => {
    const result = formatWorkout(raceTermin as RawWorkout)

    expect(raceTermin.is_race).toBe(false)
    expect(result.sport).toBe('Anderes')
    expect(result.focus).toBe('Termin')
    expect(result.is_race).toBe(true)
  })

  it('erkennt ein Rennen am is_race-Flag (Fokus Test-Race)', () => {
    const result = formatWorkout(raceFlag as RawWorkout)

    expect(result.sport).toBe('Laufen')
    expect(result.focus).toBe('Test-Race')
    expect(result.is_race).toBe(true)
  })

  it('behält einen Easy Run und macht aus null-description einen leeren String', () => {
    const result = formatWorkout(easyRegen as RawWorkout)

    expect(result.sport).toBe('Laufen')
    expect(result.focus).toBe('Regenerations-Lauf')
    expect(result.rest_day).toBe(false)
    expect(result.is_race).toBe(false)
    expect(result.description).toBe('')
  })

  it('strippt alle Ist-/Messdaten eines absolvierten Eintrags (ADR-0001)', () => {
    // quality-subthreshold ist bereits absolviert (has_actual_data: true) und trägt
    // Laps, HR, Pace, Power etc. in Activities[0].
    expect(quality.has_actual_data).toBe(true)

    const result = formatWorkout(quality as RawWorkout)

    expect(Object.keys(result).sort()).toEqual([
      'date',
      'description',
      'focus',
      'is_race',
      'name',
      'rest_day',
      'sport',
    ])

    const serialized = JSON.stringify(result)
    for (const istFeld of ['Laps', 'hr_avg', 'hr_max', 'pace', 'power_avg', 'MapURL']) {
      expect(serialized).not.toContain(istFeld)
    }
  })
})

describe('coachPlanAus', () => {
  it('lässt einen aus der Uhr übernommenen Lauf ohne Coach-Vorgabe weg (Issue #110)', () => {
    expect(coachPlanAus([uebernommenerLauf as RawWorkout])).toEqual([])
  })

  it('behält eine absolvierte Coach-Einheit, die Final Surge mit dem Lauf zusammengeführt hat', () => {
    const [einheit] = coachPlanAus([coachEinheitAbsolviert as RawWorkout])

    expect(einheit?.name).toBe('40\' easy + Strides !!!')
    expect(einheit?.description).toContain('6 Strides')
  })

  it('behält Ruhetage, Termine, Rennen und geplante Einheiten des Teams', () => {
    const plan = coachPlanAus([restDay, raceTermin, raceFlag, quality, easyRegen, uebernommenerLauf] as RawWorkout[])

    expect(plan.map(w => w.date)).toEqual([
      formatWorkout(restDay as RawWorkout).date,
      formatWorkout(raceTermin as RawWorkout).date,
      formatWorkout(raceFlag as RawWorkout).date,
      formatWorkout(quality as RawWorkout).date,
      formatWorkout(easyRegen as RawWorkout).date,
    ])
  })
})
