import { describe, it, expect } from 'vitest'
import { datenKonto } from '~~/server/utils/datenKonto'

const LAUFEND = { athlet: 'lavinia', bis: '2026-12-20T13:00:00.000Z' }

describe('datenKonto', () => {
  it('liefert ohne Vertretung das eigene Konto', () => {
    expect(datenKonto('paul', true, null)).toEqual({ userId: 'paul', vertreter: null })
  })

  it('liefert in Vertretung das vertretene Konto und nennt den Vertreter', () => {
    expect(datenKonto('paul', true, LAUFEND)).toEqual({ userId: 'lavinia', vertreter: 'paul' })
  })

  it('ignoriert eine Vertretung, wenn die Operator-Rolle inzwischen weg ist', () => {
    expect(datenKonto('paul', false, LAUFEND)).toEqual({ userId: 'paul', vertreter: null })
  })
})
