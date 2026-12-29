import { describe, it, expect } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'

import { PRODUKTNAME } from '~~/shared/produkt'
import { STARTSATZ } from '~~/shared/steuerung/startsatz'

import { d1Sqlite } from '../../../helpers/d1Sqlite'
import { buildMcpServer, VERFAHRENS_ZEILE } from '~~/server/utils/mcpServer'
import type { McpKontext } from '~~/server/utils/mcpServer'

/**
 * Der Vertrag, den der Athlet in Claude sieht: **welche** Tools es gibt, wie sie
 * heißen, wie sie im Chat angezeigt werden und welche Argumente sie verlangen.
 *
 * Diese Liste ist der Grund für den Test. Beim Umzug aus dem Durable Object in die
 * Nitro-Route (ADR-0007) wurde jede Registrierung von Hand übertragen — ein dabei
 * verlorenes Tool oder ein verrutschtes Pflichtfeld hätte sich erst gezeigt, wenn ein
 * Skill im Chat ins Leere greift. Die Beschreibungstexte sind bewusst nicht
 * mitgeprüft: sie sind Prosa und dürfen sich ändern, ohne dass ein Test bricht.
 *
 * Namen und Titel dagegen schon (Issue #58): Der **Name** ist Prompt-Material, an dem
 * das Modell auswählt, und er ist durchgängig englisch — eine halb übersetzte Liste
 * liest sich wie zwei Server. Das **`title`** ist, was der Athlet im Chat sieht, und
 * damit durchgängig deutsch. Beides ist außerdem festgenagelt, weil eine Umbenennung
 * ohne `tools/list_changed` (kein Durable Object) erst in einem neuen Chat ankommt und
 * Verfahrenstexte, Gewohnheiten und laufende Chats am alten Namen hängen (Issue #89).
 */
const ERWARTETE_TOOLS = [
  { name: 'get_planned_workouts', title: 'Coach-Plan', required: [] },
  { name: 'get_body_metrics', title: 'Körperdaten', required: ['start_date'] },
  { name: 'get_activities', title: 'Aktivitäten (Zeitraum)', required: ['start_date', 'end_date'] },
  { name: 'get_activity', title: 'Aktivität', required: ['id'] },
  { name: 'get_training_volume', title: 'Umfang und Intensität', required: ['start_date', 'end_date'] },
  { name: 'get_training_foundations', title: 'Grundlagen lesen', required: [] },
  { name: 'list_weeks', title: 'Wochen auflisten', required: [] },
  { name: 'get_week', title: 'Woche lesen', required: ['woche'] },
  { name: 'save_training_entries', title: 'Trainingsbuch schreiben', required: ['eintraege'] },
  { name: 'search_training_entries', title: 'Trainingsbuch durchsuchen', required: [] },
  { name: 'get_web_links', title: 'Links zur Weboberfläche', required: [] },
  { name: 'get_playbook', title: 'Arbeitsweise', required: [] },
  { name: 'get_playbook_onboarding', title: 'Arbeitsweise: Einstieg', required: [] },
]

/**
 * Ein Kontext, dessen Bindings beim Zugriff auffliegen. Der Server wird pro Request
 * gebaut und darf dabei **nichts** abrufen — sonst kostete schon `tools/list` einen
 * KV- und D1-Zugriff pro Aufruf.
 */
function kontextOhneZugriff(): McpKontext {
  const explodiert = new Proxy(
    {},
    {
      get() {
        throw new Error('Bindings beim Bauen des Servers berührt')
      },
    },
  )
  return {
    userId: 'paul',
    kv: explodiert as KVNamespace,
    db: explodiert as D1Database,
    bucket: explodiert as R2Bucket,
    origin: ORIGIN,
  }
}

const ORIGIN = 'https://dev.training.example.dev'

/** Ein verbundener Client gegen einen frisch gebauten Server, wie im echten Request. */
async function verbinde(kontext: McpKontext = kontextOhneZugriff()) {
  const [clientSeite, serverSeite] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1.0.0' })
  await Promise.all([
    client.connect(clientSeite),
    buildMcpServer(kontext).connect(serverSeite),
  ])
  return client
}

/**
 * Ein Kontext ohne jede eingerichtete Verbindung — der Zustand eines Athleten, der
 * gerade seinen Invite-Code eingelöst hat. D1 bleibt der explodierende Proxy: Die
 * Tools der beiden Datenquellen dürfen dort gar nicht erst ankommen.
 */
function kontextOhneVerbindungen(): McpKontext {
  return kontextMit({}, [])
}

/**
 * Ein Kontext mit gegebenem KV-Inhalt und einem Archiv, das nur `readRange` kann —
 * genug für die Garmin-Tools, solange kein Live-Abruf nötig ist. Gelesen wird über
 * die echte `KoerperdatenArchive`, deshalb ahmt die Attrappe deren SQL-Kette nach.
 */
function kontextMit(kv: Record<string, string>, archiv: { date: string }[]): McpKontext {
  const fakeKv = {
    async get(key: string) {
      return kv[key] ?? null
    },
    async put() {},
    async delete() {},
  }
  const fakeDb = {
    prepare() {
      return {
        bind() {
          return {
            async all() {
              return { results: archiv.map((d) => ({ data: JSON.stringify(d) })) }
            },
          }
        },
      }
    },
  }
  return {
    ...kontextOhneZugriff(),
    kv: fakeKv as unknown as KVNamespace,
    db: fakeDb as unknown as D1Database,
  }
}

/**
 * Die Textblöcke einer Tool-Antwort, zusammengezogen, ohne die `VERFAHRENS_ZEILE` davor:
 * Die prüft ein eigener Test, die übrigen prüfen den Inhalt.
 */
function textVon(ergebnis: unknown): string {
  const { content } = ergebnis as { content: { type: string; text?: string }[] }
  return content.filter((block) => block.text !== VERFAHRENS_ZEILE).map((block) => block.text ?? '').join('\n')
}

describe('buildMcpServer', () => {
  it('meldet sich unter dem Produktnamen', async () => {
    // Der `name` des Servers ist das, was Claude in seiner Connector-Liste zeigt
    // (Issue #59) — die einzige Stelle, an der der Athlet den Server benennen sieht.
    // `athlete-mcp` stand hier bis dahin und bedeutete ihm nichts.
    expect((await verbinde()).getServerVersion()?.name).toBe(PRODUKTNAME)
  })

  it('registriert genau die erwarteten Tools, in unveränderter Reihenfolge', async () => {
    const { tools } = await (await verbinde()).listTools()

    expect(tools.map((t) => t.name)).toEqual(ERWARTETE_TOOLS.map((t) => t.name))
  })

  it('zeigt je Tool den erwarteten deutschen Titel', async () => {
    // Der Name trägt die Auswahl des Modells, der Titel das, was der Athlet liest.
    const { tools } = await (await verbinde()).listTools()

    for (const { name, title } of ERWARTETE_TOOLS) {
      expect(tools.find((t) => t.name === name)!.title, name).toBe(title)
    }
  })

  it('verlangt je Tool genau die erwarteten Pflichtargumente', async () => {
    const { tools } = await (await verbinde()).listTools()

    for (const { name, required } of ERWARTETE_TOOLS) {
      const tool = tools.find((t) => t.name === name)!
      expect(tool.inputSchema.required ?? [], name).toEqual(required)
    }
  })

  it('zeigt im Schema des Schreib-Tools dasselbe Wochenmuster, das die Prüfung verlangt', async () => {
    // Eine Woche 54 lehnt die Registry ab (`feld.format`); das Schema soll sie Claude gar
    // nicht erst als gültig zeigen.
    const { tools } = await (await verbinde()).listTools()
    const schema = tools.find(t => t.name === 'save_training_entries')!.inputSchema as unknown as {
      properties: { eintraege: { items: { properties: Record<string, { anyOf: { pattern?: string }[] }> } } }
    }
    const felder = schema.properties.eintraege.items.properties

    for (const feld of ['woche', 'von_kw', 'bis_kw']) {
      // Nullable: das Muster steht an der Text-Variante.
      const muster = new RegExp(felder[feld]!.anyOf.find(v => v.pattern)!.pattern!)
      expect(muster.test('2026-W50'), feld).toBe(true)
      expect(muster.test('2026-W54'), feld).toBe(false)
    }
  })

  it('kennzeichnet jedes Tool mit Annotations, damit claude.ai nicht ständig fragt', async () => {
    // Issue #75: Ohne `readOnlyHint` gilt ein Tool als schreibend und destruktiv. Der Test
    // fängt künftige Tools ab, die die Annotations vergessen.
    // Einträge schreiben ist nicht idempotent: derselbe Aufruf zweimal legt eine zweite
    // Fassung an (Issue #89). Destruktiv ist es nicht, nichts wird überschrieben.
    const EINTRAEGE_SCHREIBEN = 'save_training_entries'
    const { tools } = await (await verbinde()).listTools()

    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBeTypeOf('boolean')
      expect(tool.annotations?.openWorldHint, tool.name).toBeTypeOf('boolean')
      if (tool.name === EINTRAEGE_SCHREIBEN) {
        expect(tool.annotations, tool.name).toMatchObject({
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        })
      } else {
        expect(tool.annotations?.readOnlyHint, tool.name).toBe(true)
      }
    }
  })

  it('gibt jedem Tool eine Beschreibung mit (ohne die entscheidet das Modell blind)', async () => {
    const { tools } = await (await verbinde()).listTools()

    for (const tool of tools) {
      expect(tool.description, tool.name).toBeTruthy()
    }
  })

  it('rührt beim Bauen weder KV noch D1 an', async () => {
    // Der Proxy im Kontext wirft bei jedem Zugriff — dass hier nichts fliegt, ist
    // die Zusicherung. `initialize` und `tools/list` kommen ohne I/O aus.
    await expect(verbinde()).resolves.toBeDefined()
  })
})

/**
 * Die Verfahren als Tool-Antwort (ADR-0008).
 *
 * Der Athlet lädt keinen Skill mehr hoch — der Connector liefert die Arbeitsweise
 * selbst aus. Damit hängt alles an zwei Dingen: dass der Text überhaupt ankommt, und
 * dass die `description` die Auslöser trägt, an denen das Modell erkennt, *wann* es
 * zugreift. Beides ist hier festgenagelt.
 */
describe('Verfahrens-Tools', () => {
  const VERFAHREN = [
    { name: 'get_playbook', ueberschrift: '# Verfahren: Training' },
    { name: 'get_playbook_onboarding', ueberschrift: '# Verfahren: Einstieg' },
  ]

  /**
   * Ein Athlet mit gültigem Garmin-Key und leerem Trainingsbuch: KV liefert nur den
   * Zugang, D1 ist eine leere Datenbank mit allen Migrationen. Das laufende Verfahren liest seit
   * Issue #82 den Garmin-Zustand (für den Vorspann) und seit ADR-0012 die Grundlagen.
   */
  function kontextMitGueltigemKey(): McpKontext {
    const zugang = JSON.stringify({ key: 'k', ablauf: '2099-01-01T00:00:00.000Z', token: null, token_ablauf: null })
    return {
      ...kontextOhneZugriff(),
      kv: { get: async (key: string) => (key === 'user:paul:garmin' ? zugang : null) } as unknown as KVNamespace,
      db: d1Sqlite(),
    }
  }
  const verbindeGueltig = () => verbinde(kontextMitGueltigemKey())

  for (const { name, ueberschrift } of VERFAHREN) {
    it(`${name} liefert seinen Markdown-Text`, async () => {
      const client = await verbindeGueltig()

      const antwort = textVon(await client.callTool({ name, arguments: {} }))

      expect(antwort.startsWith(ueberschrift), antwort.slice(0, 80)).toBe(true)
      expect(antwort.length).toBeGreaterThan(1000)
    })

    if (name === 'get_playbook_onboarding') {
      it(`${name} schlägt keine Athleten-Fakten nach — D1 bleibt unberührt`, async () => {
        // D1 ist der explodierende Proxy: Der Einstieg ist Arbeitsweise, kein
        // Athleten-Fakt, und braucht nicht einmal den Garmin-Zustand.
        const ergebnis = await (await verbinde()).callTool({ name, arguments: {} })

        expect(ergebnis.isError).toBeFalsy()
      })
    }
    else {
      it(`${name} liest die Grundlagen aus D1 und hängt bei leerem Buch nichts an`, async () => {
        // ADR-0012 hebt „D1 bleibt unberührt" für das laufende Verfahren auf: Es trägt die
        // aktiven Grundlagen des Athleten mit. Ein leeres Buch ergibt keinen Anhang.
        const ergebnis = await (await verbindeGueltig()).callTool({ name, arguments: {} })

        // Die Buchregeln stehen seit ADR-0016 im Verfahren selbst, ein Anhang kommt nicht dazu.
        expect(ergebnis.isError).toBeFalsy()
        expect(ergebnis.content).toHaveLength(1)
        expect((ergebnis.content as { text: string }[])[0]!.text).toContain('## Das Trainingsbuch')
      })

      it(`${name} liest D1 tatsächlich — mit explodierendem D1 bleibt das Verfahren lesbar und sagt es`, async () => {
        const ergebnis = await verbinde({ ...kontextMitGueltigemKey(), db: kontextOhneZugriff().db })
          .then(client => client.callTool({ name, arguments: {} }))

        expect(ergebnis.isError).toBeFalsy()
        expect(textVon(ergebnis)).toMatch(/^# Verfahren: /)
        expect(textVon(ergebnis)).toContain('Das Trainingsbuch war eben nicht lesbar')
      })
    }

    it(`${name} nennt weder tool_search noch deferred Tools noch eine eigene MCP-URL`, async () => {
      // Claude-Code-Mechanik, die es im claude.ai-Chat nicht gibt, und die seit
      // ADR-0007 falsche Behauptung, jeder Athlet habe seine eigene Adresse.
      const client = await verbindeGueltig()
      const tool = (await client.listTools()).tools.find((t) => t.name === name)!

      const text = textVon(await client.callTool({ name, arguments: {} }))
        + '\n' + tool.description

      expect(text).not.toContain('tool_search')
      expect(text).not.toContain('deferred')
      expect(text).not.toContain('eigene URL')
    })
  }

  it('trägt in einer Beschreibung die Auslöser von Woche und Saison (ADR-0016)', async () => {
    // Die einzige Stelle, an der das Modell erkennt, wann es zugreift.
    const { tools } = await (await verbindeGueltig()).listTools()
    const beschreibung = tools.find((t) => t.name === 'get_playbook')!.description!

    expect(beschreibung).toContain('Was steht heute')
    expect(beschreibung).toContain('auf Kurs für mein Ziel')
    expect(tools.map(t => t.name)).not.toContain('get_playbook_week')
    expect(tools.map(t => t.name)).not.toContain('get_playbook_season')
  })

  it('trennt den Einstieg von beiden — er zielt auf den Startsatz', async () => {
    // Die `description` ist die einzige Stelle, an der das Modell erkennt, wann dieses
    // Tool dran ist. Sie muss auf den einen Satz zielen, den die Einrichtung zum
    // Kopieren anbietet — ein Einstieg, der bei jedem „Hallo" anspringt, wäre für
    // alle anderen eine Plage.
    const { tools } = await (await verbindeGueltig()).listTools()
    const beschreibung = tools.find((t) => t.name === 'get_playbook_onboarding')!.description!

    expect(beschreibung).toContain(STARTSATZ)
    expect(beschreibung).toContain('Nicht aufrufen')
    // Und es verweist die gewöhnlichen Trainingsfragen weiter, statt mit den beiden
    // laufenden Verfahren um sie zu konkurrieren.
    expect(beschreibung).toContain('get_playbook ')
  })

  it('interviewt im laufenden Verfahren nicht selbst, sondern verweist auf den Einstieg', async () => {
    // Ein leerer Steuerungsplan ist das Signal „noch kein Trainingsbuch" — dafür gibt es
    // ein eigenes Verfahren (Issue #50), nicht eine zweite Fassung desselben Interviews.
    //
    // Geprüft wird der **Tool-Name** und nicht das Wort „Onboarding": Das ist seit
    // Issue #59 Repo-Sprache und darf aus dem Verfahrenstext verschwinden — der
    // Verweis selbst darf es nicht.
    const text = textVon(
      await (await verbindeGueltig()).callTool({ name: 'get_playbook', arguments: {} }),
    )

    expect(text).toContain('get_playbook_onboarding')
    expect(text).not.toContain('Kurzes Interview')
  })

  it('arbeitet im laufenden Verfahren mit Einträgen statt mit ganzen Wochen (Issue #97)', async () => {
    // Die alten Schreib-Tools gibt es nicht mehr, Anker und Übergabe gibt es im Buch aus
    // Einträgen nicht mehr (offene Punkte bleiben aktiv), und geschrieben wird nur im
    // Chat (ADR-0011).
    const text = textVon(
      await (await verbindeGueltig()).callTool({ name: 'get_playbook', arguments: {} }),
    )

    for (const veraltet of ['set_week', 'set_training_profile', 'Anker', 'Übergabe', 'bearbeiten', 'Subjektiv']) {
      expect(text, veraltet).not.toContain(veraltet)
    }
    for (const neu of ['save_training_entries', 'get_week', 'vorgeschlagen', 'schluessel', 'Meldung', 'Rückblick', 'Bewertung', 'Summe der Woche']) {
      expect(text, neu).toContain(neu)
    }
  })
})

/**
 * Das Onboarding-Verfahren (Issue #50) — der Weg vom leeren Store zum Steuerungsplan.
 *
 * Der Text ist Prosa und darf sich ändern; festgenagelt sind hier nur die Zusagen, die
 * das Verfahren überhaupt erst tragfähig machen: dass es den Zustand liest statt ihn zu
 * erfragen, dass es **nie** nach Zugangsdaten fragt, dass am Ende ein Steuerungsplan im
 * Store steht und dass es in einen neuen Chat übergibt.
 */
describe('Verfahren: Onboarding', () => {
  const onboarding = async () =>
    textVon(
      await (await verbinde()).callTool({
        name: 'get_playbook_onboarding',
        arguments: {},
      }),
    )

  it('liest den Verbindungs- und Planzustand über die vorhandenen Tools', async () => {
    const text = await onboarding()

    expect(text).toContain('get_training_foundations')
    expect(text).toContain('get_body_metrics')
    expect(text).toContain('get_planned_workouts')
    expect(text).toContain('get_web_links')
  })

  it('fragt unter keinen Umständen nach Zugangsdaten, sondern verlinkt in die Einstellungen', async () => {
    // Passwörter und MFA-Codes gehören ausschließlich in die Weboberfläche. Das ist
    // eine Invariante des Verfahrens, keine Empfehlung — deshalb steht sie hier.
    const text = await onboarding()

    expect(text).toContain('Niemals nach Zugangsdaten')
    expect(text).toContain('/einstellungen')
  })

  it('führt das inhaltliche Interview, das im Wochenverfahren entfallen ist', async () => {
    const text = await onboarding()

    for (const frage of ['Zielrennen', 'Zielzeit', 'Coach', 'Form', 'Baseline', 'Phase']) {
      expect(text, frage).toContain(frage)
    }
  })

  it('legt am Ende die Grundlagen als Einträge an — ihr Vorhandensein ist das Fertig-Signal', async () => {
    const text = await onboarding()

    expect(text).toContain('save_training_entries')
    expect(text).not.toContain('set_training_profile')
    expect(text).toContain('Fertig-Signal')
  })

  it('erklärt Steuerung und Dashboard samt Körperdaten-Index', async () => {
    const text = await onboarding()

    expect(text).toContain('Körperdaten-Index')
    // ADR-0006: der Index ist das Rohmaterial der Tagesform, nicht sie selbst. Wer
    // beide Namen synonym benutzt, hat den ADR nicht gelesen.
    expect(text).not.toContain('Tagesform-Index')
  })

  it('übergibt in einen neuen Chat — außer Garmin liefert noch keine Daten', async () => {
    const text = await onboarding()

    expect(text).toContain('neuen Chat')
    expect(text).toContain('get_playbook')
    expect(text).toContain('Erstbefüllung')
  })
})

/**
 * Was passiert, solange eine Datenquelle nicht verbunden ist (Issue #44).
 *
 * Der Zustand ist beim ersten Gespräch der Normalfall — ein Konto entsteht durch einen
 * Invite-Code, die Verbindungen richtet der Athlet danach selbst ein. Claude soll das
 * fachlich mitteilen und den Weg dorthin weiterreichen, statt eine Fehlermeldung zu
 * produzieren, an der beide hängenbleiben.
 */
describe('Tools ohne eingerichtete Verbindung', () => {
  const OHNE_VERBINDUNG = [
    { name: 'get_planned_workouts', args: { start_date: '2026-08-01', end_date: '2026-08-07' } },
    { name: 'get_planned_workouts', args: {} },
    { name: 'get_body_metrics', args: { start_date: '2026-08-01' } },
    { name: 'get_activities', args: { start_date: '2026-08-01', end_date: '2026-08-07' } },
    { name: 'get_training_volume', args: { start_date: '2026-08-01', end_date: '2026-08-07' } },
  ]

  it('bleiben alle registriert — ohne SSE gäbe es kein Nachreichen', async () => {
    // Eine später hergestellte Verbindung würde in Claudes gecachter Werkzeugliste nie
    // auftauchen, erst ein neuer Chat lädt die Liste neu (Issue #89).
    const { tools } = await (await verbinde(kontextOhneVerbindungen())).listTools()

    expect(tools.map((t) => t.name)).toEqual(ERWARTETE_TOOLS.map((t) => t.name))
  })

  for (const { name, args } of OHNE_VERBINDUNG) {
    it(`${name} antwortet fachlich mit dem Einrichtungs-Link, ohne isError`, async () => {
      const client = await verbinde(kontextOhneVerbindungen())

      const ergebnis = await client.callTool({ name, arguments: args })

      expect(ergebnis.isError, name).toBeFalsy()
      expect(textVon(ergebnis)).toContain(`${ORIGIN}/einstellungen`)
    })

    it(`${name} nennt dabei keine internen Schlüsselnamen`, async () => {
      const client = await verbinde(kontextOhneVerbindungen())

      const antwort = textVon(await client.callTool({ name, arguments: args }))

      expect(antwort).not.toContain('user:')
      expect(antwort).not.toContain('KV')
      expect(antwort).not.toContain('paul')
    })
  }

  it('nennt die Datenquelle beim Namen, den der Athlet kennt', async () => {
    const client = await verbinde(kontextOhneVerbindungen())

    expect(
      textVon(await client.callTool({ name: 'get_planned_workouts', arguments: {} })),
    ).toContain('Final Surge')
    expect(
      textVon(await client.callTool({ name: 'get_body_metrics', arguments: { start_date: '2026-08-01' } })),
    ).toContain('Garmin')
  })

  it('lässt die Steuerung unberührt — sie braucht keine externe Verbindung', async () => {
    const kontext = { ...kontextOhneVerbindungen(), db: kontextOhneZugriff().db }
    // Der Grund, warum es kein Alles-oder-Nichts-Tor gibt: Die Steuerung ist ab
    // Sekunde eins nutzbar, auch wenn noch gar nichts verbunden ist.
    const client = await verbinde(kontext)

    const ergebnis = await client.callTool({ name: 'list_weeks', arguments: {} })

    // D1 ist im Kontext der explodierende Proxy: Dass dieser Aufruf *überhaupt*
    // dorthin durchgeht, ist die Aussage — er wird von keinem Verbindungs-Tor
    // abgefangen.
    expect(ergebnis.isError).toBe(true)
    expect(textVon(ergebnis)).toContain('Bindings')
  })

  it('get_web_links trägt den Einrichtungs-Link', async () => {
    const client = await verbinde(kontextOhneVerbindungen())

    const antwort = textVon(
      await client.callTool({ name: 'get_web_links', arguments: {} }),
    )

    expect(antwort).toContain(`${ORIGIN}/einstellungen`)
    expect(antwort).toContain(`${ORIGIN}/steuerung`)
  })
})

/**
 * `get_web_links` liefert **benannte Felder** (Issue #58).
 *
 * Der frühere Name versprach einen Link, es waren immer mehrere. Die Verfahrenstexte
 * schicken den Athleten mal in die Einstellungen, mal auf die Steuerung — über einen
 * Feldnamen greifen sie genau den, den sie meinen, statt ihn aus einer Aufzählung
 * herauszulesen.
 *
 * Seit Issue #60 sind es fünf: Startseite und Verläufe liegen nicht mehr auf derselben
 * Adresse.
 */
describe('get_web_links', () => {
  it('antwortet mit einem JSON-Objekt, dessen Felder die fünf Flächen benennen', async () => {
    const antwort = textVon(
      await (await verbinde()).callTool({ name: 'get_web_links', arguments: {} }),
    )

    expect(JSON.parse(antwort)).toEqual({
      start: `${ORIGIN}/`,
      dashboard: `${ORIGIN}/dashboard`,
      steuerung: `${ORIGIN}/steuerung`,
      tagVorlage: `${ORIGIN}/tag/YYYY-MM-DD`,
      einrichtung: `${ORIGIN}/einstellungen`,
    })
  })
})

/**
 * Garmin seit der Personal API (ADR-0004): ohne gültigen Key eine Erklärung samt
 * Link — und trotzdem das Archiv, das die Bestandsathleten aus der Zeit davor haben.
 */
describe('Garmin-Tools und der Personal API Key', () => {
  const ALTER_TAG = { date: '2020-01-01', hrv: null, sleep: null, stress: { avg: 30, max: 80 }, body_battery: null }
  const zugang = (ablauf: string) =>
    JSON.stringify({ key: 'k', ablauf, token: null, token_ablauf: null })
  const inTagen = (tage: number) => new Date(Date.now() + tage * 86_400_000).toISOString()

  it('erklärt einem Login von vor dem Umstieg, was zu tun ist, und liefert das Archiv mit', async () => {
    const client = await verbinde(
      kontextMit(
        { 'user:paul:garmin': JSON.stringify({ di_token: 'a', di_refresh_token: 'b', di_client_id: 'c' }) },
        [ALTER_TAG],
      ),
    )

    const ergebnis = await client.callTool({
      name: 'get_body_metrics',
      arguments: { start_date: '2020-01-01' },
    })
    const text = textVon(ergebnis)

    expect(ergebnis.isError).toBeFalsy()
    expect(text).toContain('Personal API Key')
    expect(text).toContain(`${ORIGIN}/einstellungen`)
    expect(text).toContain('Mi 01.01.: Stress Ø 30')
  })

  it('nennt einen abgelaufenen Key beim Datum', async () => {
    const client = await verbinde(kontextMit({ 'user:paul:garmin': zugang('2026-01-10T00:00:00.000Z') }, []))

    const text = textVon(
      await client.callTool({ name: 'get_body_metrics', arguments: { start_date: '2020-01-01' } }),
    )

    expect(text).toContain('am 10.01.2026 abgelaufen')
  })

  it('erinnert ab 14 Tagen vor Ablauf in einer eigenen Zeile', async () => {
    const client = await verbinde(kontextMit({ 'user:paul:garmin': zugang(inTagen(5)) }, [ALTER_TAG]))

    const text = textVon(
      await client.callTool({ name: 'get_body_metrics', arguments: { start_date: '2020-01-01' } }),
    )

    expect(text).toContain('läuft am')
    expect(text).toContain('Sprich ihn darauf an')
    expect(text).toContain('Mi 01.01.: Stress Ø 30')
  })

  it('schweigt über den Ablauf, solange er weiter weg ist', async () => {
    const client = await verbinde(kontextMit({ 'user:paul:garmin': zugang(inTagen(60)) }, [ALTER_TAG]))

    const text = textVon(
      await client.callTool({ name: 'get_body_metrics', arguments: { start_date: '2020-01-01' } }),
    )

    expect(text).not.toContain('läuft am')
  })

  describe('get_body_metrics kompakt oder mit details', () => {
    const OHNE_KEY = { 'user:paul:garmin': JSON.stringify({ di_token: 'a', di_refresh_token: 'b', di_client_id: 'c' }) }
    const VOLLER_TAG = {
      date: '2020-01-02',
      hrv: { status: 'LOW', last_night_avg: 31, weekly_avg: 34, baseline_low: 35, baseline_high: 45 },
      sleep: { duration_seconds: 23_700, deep_seconds: 3600, light_seconds: 12_000, rem_seconds: 6000, awake_seconds: 2100, score: 70, score_qualifier: 'FAIR', avg_stress: 18, resting_heart_rate: 54 },
      stress: { avg: 30, max: 90 },
      body_battery: { charged: 40, drained: 55, events: [{ type: 'SLEEP', start: '2020-01-01T23:10', duration_minutes: 395, impact: 40, feedback: null }] },
      vo2max: 55.3,
    }

    it('liefert standardmäßig je Tag eine Zeile wie get_week, Tage ohne Daten erkennbar, die Hinweise vorne', async () => {
      const client = await verbinde(kontextMit(OHNE_KEY, [ALTER_TAG, VOLLER_TAG]))

      const { content } = await client.callTool({
        name: 'get_body_metrics',
        arguments: { start_date: '2020-01-01', end_date: '2020-01-03' },
      }) as { content: { text: string }[] }
      const bloecke = content.map(b => b.text).filter(t => t !== VERFAHRENS_ZEILE)

      expect(bloecke[0]).toContain('Personal API Key')
      const daten = bloecke.at(-1)!
      expect(daten).toContain('Mi 01.01.: Stress Ø 30\n'
        + 'Do 02.01.: Ruhepuls 54 · HRV 31 (Wochenschnitt 34 · LOW) · Schlaf 6:35 h, Score 70 · Stress Ø 30 · Body Battery +40/−55\n'
        + 'Fr 03.01.: keine Daten')
      expect(daten).toContain('`details: true`')
      expect(daten).not.toContain('VO2max 55')
      expect(daten).not.toContain('"date"')
    })

    it('liefert mit details das volle JSON samt Body-Battery-Ereignissen', async () => {
      const client = await verbinde(kontextMit(OHNE_KEY, [VOLLER_TAG]))

      const text = textVon(await client.callTool({
        name: 'get_body_metrics',
        arguments: { start_date: '2020-01-02', details: true },
      }))

      expect(text).toContain('"date": "2020-01-02"')
      expect(text).toContain('"resting_heart_rate": 54')
      expect(text).toContain('"type": "SLEEP"')
    })
  })
})

/**
 * Das Verfahren variiert nach dem Zustand der Garmin-Verbindung (Issue #82).
 *
 * Mit dem Umstieg auf die Personal API (ADR-0004) verlieren alle Bestandsathleten ihre
 * Verbindung, und es gibt keine Rundmail. Die Playbook-Tools zieht Claude bei jeder
 * Trainingsfrage zuerst — auch mit einer gecachten Werkzeugliste von vor dem Umstieg.
 * Deshalb steht dort, vor dem Verfahren, ein eigener Absatz, der allein tragen muss.
 */
describe('Verfahren ohne gültigen Garmin-Key', () => {
  const ALTES_BUENDEL = JSON.stringify({ di_token: 'a', di_refresh_token: 'b', di_client_id: 'c' })
  const zugang = (ablauf: string) =>
    JSON.stringify({ key: 'k', ablauf, token: null, token_ablauf: null })
  const inTagen = (tage: number) => new Date(Date.now() + tage * 86_400_000).toISOString()

  /** Die Text-Blöcke einer Tool-Antwort, einzeln. */
  async function bloecke(name: string, kv: Record<string, string>): Promise<string[]> {
    // Leeres Trainingsbuch: Das laufende Verfahren liest seit ADR-0012 die Grundlagen aus D1.
    const kontext = { ...kontextMit(kv, []), db: d1Sqlite() }
    const ergebnis = await (await verbinde(kontext)).callTool({ name, arguments: {} })
    expect(ergebnis.isError).toBeFalsy()
    return (ergebnis.content as { text: string }[]).map((b) => b.text)
  }

  for (const name of ['get_playbook']) {
    describe(name, () => {
      it('stellt ohne jeden Eintrag einen eigenen Absatz mit dem Einrichtungs-Link voran', async () => {
        const [vorspann, verfahren] = await bloecke(name, {})

        expect(vorspann).toContain('Personal API Key')
        expect(vorspann).toContain(`${ORIGIN}/einstellungen`)
        expect(verfahren).toMatch(/^# Verfahren: /)
      })

      it('erklärt einem Login von vor dem Umstieg, was sich geändert hat und was zu tun ist', async () => {
        const [vorspann, verfahren] = await bloecke(name, { 'user:paul:garmin': ALTES_BUENDEL })

        // Was sich geändert hat — beschreibend, nicht verbietend (Glossar *Verfahren*).
        expect(vorspann).toContain('nicht mehr aus Strava')
        expect(vorspann).toContain('früheren Garmin-Login')
        // Was es für dieses Gespräch heißt.
        expect(vorspann).toContain('keine neuen Aktivitäten und Körperdaten')
        expect(vorspann).toContain('Archiv')
        // Was der Athlet tun soll, wie lange es dauert, und dass Claude es anspricht.
        expect(vorspann).toContain('Garmin Connect')
        expect(vorspann).toContain(`${ORIGIN}/einstellungen`)
        expect(vorspann).toContain('zwei Minuten')
        expect(vorspann).toContain('läuft')
        expect(vorspann).toContain('zu Beginn')
        expect(verfahren).toMatch(/^# Verfahren: /)
      })

      it('nennt einen abgelaufenen Key beim Datum', async () => {
        const [vorspann] = await bloecke(name, { 'user:paul:garmin': zugang('2026-01-10T00:00:00.000Z') })

        expect(vorspann).toContain('am 10.01.2026 abgelaufen')
        expect(vorspann).toContain(`${ORIGIN}/einstellungen`)
      })

      it('bleibt mit gültigem Key unverändert — nur das Verfahren', async () => {
        const antwort = await bloecke(name, { 'user:paul:garmin': zugang(inTagen(200)) })

        expect(antwort).toHaveLength(1)
        expect(antwort[0]).toMatch(/^# Verfahren: /)
      })

      it('stellt bei fälligem Ablauf-Hinweis dessen Zeile voran', async () => {
        const [hinweis, verfahren] = await bloecke(name, { 'user:paul:garmin': zugang(inTagen(5)) })

        expect(hinweis).toContain('läuft am')
        expect(hinweis).toContain('Sprich ihn darauf an')
        expect(verfahren).toMatch(/^# Verfahren: /)
      })
    })
  }

  it('spricht in den Garmin-Tools denselben Kern wie im Vorspann', async () => {
    // Zwei Formulierungen derselben Lage drifteten auseinander (Issue #82, Punkt 2).
    const [vorspann] = await bloecke('get_playbook', { 'user:paul:garmin': ALTES_BUENDEL })
    const tool = textVon(
      await (await verbinde(kontextMit({ 'user:paul:garmin': ALTES_BUENDEL }, []))).callTool({
        name: 'get_body_metrics',
        arguments: { start_date: '2020-01-01' },
      }),
    )

    expect(tool).toContain('nicht mehr aus Strava')
    expect(tool).toContain('zwei Minuten')
    expect(vorspann).toContain('nicht mehr aus Strava')
  })

  it('lässt den Einstieg außen vor — er liest weiter weder KV noch D1', async () => {
    const ergebnis = await (await verbinde()).callTool({ name: 'get_playbook_onboarding', arguments: {} })

    expect(ergebnis.isError).toBeFalsy()
    expect(textVon(ergebnis)).toMatch(/^# Verfahren: Einstieg/)
  })
})

/**
 * Die Aktivitäten (Issue #77): archive-first aus D1, Verläufe aus R2. Ohne gültigen
 * Key liefern die Tools wie die Körperdaten das Archiv samt Erklärung.
 */
describe('Aktivitäts-Tools', () => {
  const LAUF = {
    id: 1001,
    date: '2020-01-01',
    sport: 'running',
    type: 'running',
    start_local: '2020-01-01T08:00:00',
    distance_km: 10,
    duration_s: 3000,
    elevation_gain_m: 20,
    hr_time_in_zone_s: [0, 3000, 0, 0, 0],
    laps: [{ nr: 1, distance_km: 10, pace: '5:00' }],
    has_streams: true,
  }
  const VERLAEUFE = {
    start: '2020-01-01T07:00:00.000Z',
    time_s: [0, 1, 2, 3],
    distance_m: [0, 3, 6, 9],
    heart_rate: [100, 110, 120, 130],
    speed_mps: [3, 3, 3, 3],
    altitude_m: [40, 40, 40, 40],
    cadence_spm: [170, 170, 170, 170],
    power_w: [300, 300, 300, 300],
  }
  const ABGELOESTER_LOGIN = {
    'user:paul:garmin': JSON.stringify({ di_token: 'a', di_refresh_token: 'b', di_client_id: 'c' }),
  }

  /** Wie `kontextMit`, dazu `first()` für die Einzelabfrage und ein Bucket über einer Map. */
  function kontextAktivitaeten(aktivitaeten: typeof LAUF[], r2: Record<string, unknown> = {}): McpKontext {
    const fakeDb = {
      prepare() {
        return {
          bind(...werte: unknown[]) {
            return {
              async all() {
                return { results: aktivitaeten.map((a) => ({ data: JSON.stringify(a) })) }
              },
              async first() {
                const a = aktivitaeten.find((x) => werte.includes(x.id))
                return a ? { data: JSON.stringify(a) } : null
              },
            }
          },
        }
      },
    }
    const fakeBucket = {
      async get(pfad: string) {
        return pfad in r2 ? { json: async () => r2[pfad] } : null
      },
    }
    return {
      ...kontextMit(ABGELOESTER_LOGIN, []),
      db: fakeDb as unknown as D1Database,
      bucket: fakeBucket as unknown as R2Bucket,
    }
  }

  it('get_activities liefert ohne gültigen Key das Archiv samt Erklärung', async () => {
    const client = await verbinde(kontextAktivitaeten([LAUF]))

    const ergebnis = await client.callTool({
      name: 'get_activities',
      arguments: { start_date: '2020-01-01', end_date: '2020-01-01' },
    })
    const text = textVon(ergebnis)

    expect(ergebnis.isError).toBeFalsy()
    expect(text).toContain('Personal API Key')
    expect(text).toContain('"pace": "5:00"')
  })

  it('get_training_volume fasst je Woche und Sportart zusammen', async () => {
    const client = await verbinde(kontextAktivitaeten([LAUF]))

    const text = textVon(await client.callTool({
      name: 'get_training_volume',
      arguments: { start_date: '2020-01-01', end_date: '2020-01-01' },
    }))

    expect(text).toContain('"week": "2020-W01"')
    expect(text).toContain('"distance_km": 10')
  })

  it('get_activity liefert eine Aktivität mit Runden, ohne Verläufe, wenn keine verlangt sind', async () => {
    const client = await verbinde(kontextAktivitaeten([LAUF]))

    const text = textVon(await client.callTool({ name: 'get_activity', arguments: { id: 1001 } }))

    expect(JSON.parse(text)).toMatchObject({ id: 1001, laps: [{ nr: 1 }] })
    expect(JSON.parse(text).streams).toBeUndefined()
  })

  it('get_activity dünnt die Verläufe aus R2 auf die verlangte Auflösung aus', async () => {
    const client = await verbinde(kontextAktivitaeten([LAUF], { 'paul/1001/verlaeufe.json': VERLAEUFE }))

    const text = textVon(await client.callTool({
      name: 'get_activity',
      arguments: { id: 1001, streams: true, resolution: 10 },
    }))

    expect(JSON.parse(text).streams).toMatchObject({ points: 4, pace: ['5:33', '5:33', '5:33', '5:33'] })
  })

  it('get_activity sagt bei einer unbekannten Id, woher die Ids kommen', async () => {
    const client = await verbinde(kontextAktivitaeten([]))

    const ergebnis = await client.callTool({ name: 'get_activity', arguments: { id: 42 } })

    expect(ergebnis.isError).toBeFalsy()
    expect(textVon(ergebnis)).toContain('get_activities')
  })
})

describe('Strikte Eingabeschemas', () => {
  it('meldet einen unbekannten Parameter beim Namen, statt ihn still zu verwerfen', async () => {
    // Dritte Abnahme zu #110: Nach der Umbenennung `kw` → `woche` kam mit einem alten
    // Schema nur „Invalid input at woche".
    const client = await verbinde()

    let meldung: string
    try {
      meldung = textVon(await client.callTool({ name: 'get_week', arguments: { kw: '2026-W50' } }))
    } catch (err) {
      meldung = String(err)
    }

    expect(meldung).toContain('kw')
    expect(meldung).toMatch(/unrecognized|unbekannt/i)
  })

  it('lehnt eine Woche ab, die es nicht gibt, und nennt das Format', async () => {
    const client = await verbinde()

    for (const woche of ['2026-W99', '2026-W00', '2027-W53']) {
      let meldung: string
      try {
        const ergebnis = await client.callTool({ name: 'get_week', arguments: { woche } })
        expect(ergebnis.isError, woche).toBe(true)
        meldung = textVon(ergebnis)
      } catch (err) {
        meldung = String(err)
      }
      expect(meldung, woche).toContain('YYYY-Www')
    }
  })

  it('kennzeichnet jedes Eingabeschema als geschlossen', async () => {
    const { tools } = await (await verbinde()).listTools()

    for (const tool of tools) {
      expect((tool.inputSchema as { additionalProperties?: unknown }).additionalProperties, tool.name).toBe(false)
    }
  })
})
