import { describe, it, expect, beforeEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { leseGrundlagen } from '~~/shared/steuerung/grundlagen'
import { TOOL_SCHREIBEN } from '~~/shared/steuerung/trainingsbuch'

import { d1Sqlite } from '../../../helpers/d1Sqlite'
import { buildMcpServer, vertretungsSatz } from '~~/server/utils/mcpServer'
import type { McpKontext } from '~~/server/utils/mcpServer'

/**
 * Die *Vertretung* am MCP-Endpunkt, getestet an der Naht des Servers: Der Operator
 * arbeitet in seinem Claude mit dem Trainingsbuch eines anderen Athleten. Welcher
 * Athlet das ist, steht schon in `userId` (aufgelöst in `resolveMcpAthlet`); hier geht
 * es darum, was Claude darüber erfährt und was am Buch hängen bleibt.
 */

const VERTRETUNG = { vertreter: 'paul', vertreterName: 'Paul', athletName: 'Lavinia' }

const GUELTIGER_KEY = JSON.stringify({ key: 'k', ablauf: '2099-01-01T00:00:00.000Z', token: 't', token_ablauf: '2099-01-01T00:00:00.000Z' })

function kv(): KVNamespace {
  const werte = new Map<string, string>([['user:lavinia:garmin', GUELTIGER_KEY]])
  return {
    async get(key: string) { return werte.get(key) ?? null },
    async put(key: string, wert: string) { werte.set(key, wert) },
    async delete(key: string) { werte.delete(key) },
  } as unknown as KVNamespace
}

let db: D1Database
beforeEach(() => {
  db = d1Sqlite()
})

async function verbinde(vertretung: McpKontext['vertretung']) {
  const kontext: McpKontext = {
    userId: 'lavinia',
    db,
    kv: kv(),
    bucket: { async put() {}, async get() { return null } } as unknown as R2Bucket,
    origin: 'https://dev.training.example.dev',
    jetzt: () => new Date('2026-12-20T10:00:00Z'),
    vertretung,
  }
  const [clientSeite, serverSeite] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1.0.0' })
  await Promise.all([client.connect(clientSeite), buildMcpServer(kontext).connect(serverSeite)])
  return client
}

const REGEL = { art: 'regel', titel: 'Kein Tempo nach schlechter Nacht', status: 'aktiv', urheber: 'athlet' }

function texte(ergebnis: unknown): string[] {
  return (ergebnis as { content: { text: string }[] }).content.map(b => b.text)
}

describe('Vertretung am MCP-Endpunkt', () => {
  it('nennt Claude zuerst, wessen Buch es ist und wer am Chat sitzt', () => {
    const satz = vertretungsSatz(VERTRETUNG)
    expect(satz).toContain('Lavinia')
    expect(satz).toContain('Paul')
  })

  it('stellt den Satz vor jede Antwort, lesend wie schreibend', async () => {
    const claude = await verbinde(VERTRETUNG)

    const geschrieben = texte(await claude.callTool({ name: TOOL_SCHREIBEN, arguments: { eintraege: [REGEL] } }))
    const gelesen = texte(await claude.callTool({ name: 'get_training_foundations', arguments: {} }))
    const links = texte(await claude.callTool({ name: 'get_web_links', arguments: {} }))

    for (const antwort of [geschrieben, gelesen, links]) {
      expect(antwort[0]).toBe(vertretungsSatz(VERTRETUNG))
    }
  })

  it('stellt ihn auch vor eine leere Antwort: Claude soll in keinem Fall glauben, es sei das eigene Buch', async () => {
    const claude = await verbinde(VERTRETUNG)

    const gelesen = texte(await claude.callTool({ name: 'get_training_foundations', arguments: {} }))

    expect(gelesen[0]).toBe(vertretungsSatz(VERTRETUNG))
  })

  it('stellt ihn auch vor einen Fehler, den ein Tool wirft', async () => {
    db = {
      prepare() {
        throw new Error('D1 nicht erreichbar')
      },
    } as unknown as D1Database
    const claude = await verbinde(VERTRETUNG)

    const ergebnis = await claude.callTool({ name: 'get_training_foundations', arguments: {} })

    expect(ergebnis.isError).toBe(true)
    expect(texte(ergebnis)).toEqual([vertretungsSatz(VERTRETUNG), 'D1 nicht erreichbar'])
  })

  it('stellt ohne Vertretung nichts davor', async () => {
    const claude = await verbinde(null)

    const geschrieben = texte(await claude.callTool({ name: TOOL_SCHREIBEN, arguments: { eintraege: [REGEL] } }))

    expect(geschrieben.join('\n')).not.toContain('vertritt')
  })

  it('hält an jeder Fassung fest, wer sie in Vertretung geschrieben hat', async () => {
    const vertreten = await verbinde(VERTRETUNG)
    await vertreten.callTool({ name: TOOL_SCHREIBEN, arguments: { eintraege: [REGEL] } })
    const selbst = await verbinde(null)
    await selbst.callTool({ name: TOOL_SCHREIBEN, arguments: { eintraege: [{ id: 'e1', text: 'Unter 70 HRV', warum: 'genauer' }] } })

    const { gruppen } = await leseGrundlagen(db, 'lavinia')
    const fassungen = gruppen.flatMap(g => g.geltend).find(e => e.eintrag.id === 'e1')!.fassungen!

    expect(fassungen.map(f => f.vertreter)).toEqual(['paul', null])
  })
})
