import { describe, expect, it, vi } from 'vitest'

import { DATUM_SCHEMA, imZeitraum } from './zeitraumEingabe'

const daten = (text: string) => ({ content: [{ type: 'text' as const, text }] })

describe('DATUM_SCHEMA', () => {
  it('nimmt ein gültiges Kalenderdatum', () => {
    expect(DATUM_SCHEMA.safeParse('2026-03-02').success).toBe(true)
  })

  it('lehnt Kurzschreibweise und Tage ab, die es nicht gibt', () => {
    expect(DATUM_SCHEMA.safeParse('2026-1-5').success).toBe(false)
    expect(DATUM_SCHEMA.safeParse('2026-11-31').success).toBe(false)
  })
})

describe('imZeitraum', () => {
  it('reicht einen Zeitraum innerhalb der Grenze unverändert durch', async () => {
    const antwort = vi.fn(async () => daten('[]'))

    const ergebnis = await imZeitraum('2026-03-01', '2026-03-02', 366, antwort)

    expect(antwort).toHaveBeenCalledWith('2026-03-01', '2026-03-02')
    expect(ergebnis).toEqual(daten('[]'))
  })

  it('kappt einen zu langen Zeitraum und stellt den Hinweis vor die Daten', async () => {
    const antwort = vi.fn(async () => daten('[]'))

    const ergebnis = await imZeitraum('2018-01-01', '2026-11-30', 731, antwort)

    expect(antwort).toHaveBeenCalledWith('2024-11-30', '2026-11-30')
    expect(ergebnis.content).toHaveLength(2)
    expect(ergebnis.content[0]!.text).toContain('2018-01-01')
    expect(ergebnis.content[1]!.text).toBe('[]')
    expect(ergebnis).not.toHaveProperty('isError')
  })

  it('fragt bei vertauschtem Start und Ende gar nicht erst nach', async () => {
    const antwort = vi.fn(async () => daten('[]'))

    const ergebnis = await imZeitraum('2026-03-05', '2026-03-01', 366, antwort)

    expect(antwort).not.toHaveBeenCalled()
    expect(ergebnis).toMatchObject({ isError: true })
  })
})
