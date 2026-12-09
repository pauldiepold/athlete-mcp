/**
 * Die Art-Registry des Trainingsbuchs (ADR-0015): die **einzige** Stelle, an der steht,
 * welche Arten es gibt und was für sie gilt.
 *
 * Aus ihr lesen die Prüfung im Schreib-Tool (`pruefeAufruf`), das Eingabeschema und
 * der Teil der Beschreibung des Schreib-Tools, der Felder je Art nennt
 * (`ARTEN`, `STATUS`, `URHEBER`, `beschreibeArten`), sowie Gruppierung und Reihenfolge
 * im Lieferformat und im Anhang der Verfahren (`lieferGruppe`). Niemand sonst hält eine
 * Liste von Arten.
 *
 * Daten, keine Regel-Sprache: Felder, Sperrbarkeit und Gruppen stehen als Werte da. Was
 * sich so nicht ausdrücken lässt, ist eine kleine benannte Prüfung weiter unten. Jede
 * Prüfung hat einen Namen (`PRUEFUNGEN`) und genau einen Test über den MCP-Server, der
 * nach ihr heißt.
 *
 * Framework-frei: kennt weder MCP noch D1. Was eine Art *bedeutet*, steht im Glossar
 * (`CONTEXT.md`), wann Claude sie schreibt, im Verfahren.
 */

/**
 * Alle Arten, die das Schreib-Tool im Schema anbietet: die Kern-Arten der Grundlagen,
 * die der Woche und `thema` für alles außerhalb des Kerns. Das Enum ist von Anfang an
 * vollständig, damit sich das Tool-Schema nicht mit jedem Ticket ändert — eine
 * geänderte Werkzeugliste sieht ein Athlet erst nach Neueinrichtung des Connectors.
 * Welche davon schon beschrieben sind, sagt `ARTEN_BESCHRIEBEN`; die übrigen lehnt die
 * Prüfung `art.noch-nicht-unterstuetzt` ab.
 */
export const ARTEN = [
  // Grundlagen
  'konfiguration',
  'profil',
  'form',
  'baseline',
  'rennen',
  'block',
  'regel',
  'beobachtung',
  'begriff',
  'offener_punkt',
  'entscheidung',
  'beschwerde',
  // Woche
  'wochenkopf',
  'tag',
  'bewertung',
  'meldung',
  'rueckblick',
  // Alles außerhalb des Kerns
  'thema',
] as const
export type Art = (typeof ARTEN)[number]

/** Die vier Status (Glossar *Status*). Jeder Übergang ist erlaubt, außer wo eine Art es anders sagt. */
export const STATUS = ['vorgeschlagen', 'aktiv', 'erledigt', 'verworfen'] as const
export type Status = (typeof STATUS)[number]

/** Wessen Aussage oder Vorgabe ein Eintrag ist (Glossar *Urheber*). */
export const URHEBER = ['athlet', 'coach', 'claude', 'dritte'] as const
export type Urheber = (typeof URHEBER)[number]

/**
 * Die Felder einer Fassung, in der Reihenfolge der Kopfzeile im Lieferformat. Dazu kommen
 * im Schreib-Tool `id`, `art` und `warum`, die keine Felder des Stands sind.
 */
export const FELDER = [
  'titel',
  'text',
  'status',
  'urheber',
  'woche',
  'datum',
  'aktivitaet_id',
  'block',
  'von_kw',
  'bis_kw',
  'zielrennen',
  'schluessel',
  'sperre',
] as const
export type Feld = (typeof FELDER)[number]

/** Alle Namen, die ein Eintrag im Schreib-Tool tragen darf. */
export const EINGABE_FELDER = ['id', 'art', ...FELDER, 'warum'] as const

/** Der vollständige Stand eines Eintrags in einer Fassung. Leere Felder sind `null`. */
export interface Stand {
  titel: string
  text: string | null
  status: Status
  urheber: Urheber
  woche: string | null
  datum: string | null
  aktivitaet_id: number | null
  block: string | null
  von_kw: string | null
  bis_kw: string | null
  zielrennen: string | null
  schluessel: boolean
  sperre: boolean
}

/** Ein Eintrag des Athleten mit seinem gültigen Stand (der neuesten Fassung). */
export interface Eintrag {
  id: string
  /** Fortlaufende Nummer je Athlet: die Reihenfolge des Anlegens. */
  nr: number
  art: string
  stand: Stand
  /** Zeitpunkt der neuesten Fassung (ISO, UTC). */
  zeitpunkt: string
}

/** Eine Fassung eines Eintrags. */
export interface Fassung {
  nr: number
  zeitpunkt: string
  warum: string | null
  stand: Stand
}

/** Wie ein Feld bei einer Art vorkommt. Fehlt es in `felder`, ist es verboten. */
type Feldregel = 'pflicht' | 'erlaubt'

/** Was für eine Art gilt. */
export interface ArtBeschreibung {
  /** Wie die Art am Nutzer heißt (Singular). */
  bezeichnung: string
  /** Überschrift ihrer Gruppe im Lieferformat. */
  gruppe: string
  /** Position im Lieferformat: kleinere zuerst, Lücken für spätere Arten. */
  reihenfolge: number
  /** Die erlaubten Felder samt Pflicht. Jedes nicht genannte Feld ist verboten (`feld.nicht-erlaubt`). */
  felder: Partial<Record<Feld, Feldregel>>
  /** Verbotene Felder, deren Verbot eine eigene, benannte Prüfung mit eigenem Grund hat. */
  verbotenMit?: Partial<Record<Feld, PruefName>>
  /** Darf eine Sperre tragen (dann ist `sperre` erlaubt). */
  sperrbar: boolean
  /** Gehört als aktiver Eintrag ohne Woche in den Anhang der Verfahren (ADR-0012). */
  imVerfahren: boolean
  /**
   * Höchstens so viele nicht verworfene Einträge dieser Art (je Athlet bzw. je Woche).
   * Fehlt: keine Obergrenze. Kommt mit den Arten, die eine haben (#90, #91).
   */
  hoechstens?: number
  /**
   * Status-Sonderfall: Nach der ersten Fassung ist nur noch dieser Status möglich (die
   * Meldung, #91). Fehlt: jeder Übergang ist erlaubt.
   */
  nachErsterFassungNur?: Status
}

/** Was jede Art trägt: Titel in einer Zeile, Status und Urheber Pflicht, Text frei. */
const GRUNDFELDER = { titel: 'pflicht', text: 'erlaubt', status: 'pflicht', urheber: 'pflicht' } as const

/**
 * Die beschriebenen Arten. Eine Art ohne Eintrag hier steht zwar im Enum, wird aber
 * noch abgelehnt (`art.noch-nicht-unterstuetzt`).
 */
export const ARTEN_BESCHRIEBEN: Partial<Record<Art, ArtBeschreibung>> = {
  /**
   * Regel: eine persönliche Vorgabe, die Claude von selbst prüft. Sie steht **immer** in
   * den Grundlagen — eine Woche hätte sie nur, wenn sie kopiert würde, und genau so
   * entstanden in #71 vier Fassungen derselben Ampel. Gilt sie nur für einen Block,
   * trägt sie den Block. Sperrbar, weil eine widerlegte Regel ein Fehler ist, den Claude
   * nicht wiederholen soll.
   */
  regel: {
    bezeichnung: 'Regel',
    gruppe: 'Regeln',
    reihenfolge: 70,
    felder: { ...GRUNDFELDER, block: 'erlaubt' },
    verbotenMit: { woche: 'regel.ohne-woche' },
    sperrbar: true,
    imVerfahren: true,
  },
  /**
   * Beobachtung: eine Hypothese über den Athleten, die sich bestätigen oder widerlegen
   * lässt. Es gibt sie in den Grundlagen und in einer Woche (dann mit `woche`). Sperrbar:
   * Eine widerlegte Annahme ist der typische Fehler, den Claude sonst wiederholt.
   */
  beobachtung: {
    bezeichnung: 'Beobachtung',
    gruppe: 'Beobachtungen',
    reihenfolge: 80,
    felder: { ...GRUNDFELDER, woche: 'erlaubt', block: 'erlaubt' },
    sperrbar: true,
    imVerfahren: true,
  },
}

/** Ist das eine Art aus dem Enum? */
export function istArt(wert: unknown): wert is Art {
  return typeof wert === 'string' && (ARTEN as readonly string[]).includes(wert)
}

/** Die Beschreibung einer Art, falls sie schon beschrieben ist. */
export function beschreibung(art: string): ArtBeschreibung | undefined {
  return istArt(art) ? ARTEN_BESCHRIEBEN[art] : undefined
}

/** Gruppe und Position eines Eintrags im Lieferformat. Unbekanntes landet am Ende. */
export function lieferGruppe(art: string): { gruppe: string, reihenfolge: number } {
  const b = beschreibung(art)
  return b ? { gruppe: b.gruppe, reihenfolge: b.reihenfolge } : { gruppe: 'Sonstiges', reihenfolge: 1000 }
}

/** Darf ein Eintrag dieser Art im Anhang der Verfahren stehen? */
export function imVerfahren(art: string): boolean {
  return beschreibung(art)?.imVerfahren ?? false
}

/** Die erlaubten Felder einer Art samt Regel, die Sperre eingeschlossen. */
function felderVon(b: ArtBeschreibung): Partial<Record<Feld, Feldregel>> {
  return b.sperrbar ? { ...b.felder, sperre: 'erlaubt' } : b.felder
}

/**
 * Worauf ein Verweis-Feld zeigen muss. Ein Block-Verweis auf eine Regel wäre eine
 * Geltung, die nie endet; ein Zielrennen, das kein Rennen ist, könnte *Zu klären* nicht
 * prüfen.
 */
const VERWEISE: Partial<Record<Feld, Art>> = { block: 'block', zielrennen: 'rennen' }

/**
 * Höchstens so viele Sperren je Athlet (Glossar *Sperre*): Nur ihr Titel geht ins
 * Verfahren, und eine lange Liste wird nicht mehr befolgt (#71).
 */
export const HOECHSTENS_SPERREN = 10

/** Der Teil der Beschreibung des Schreib-Tools, der die Felder je Art nennt. */
export function beschreibeArten(): string {
  const beschrieben = Object.entries(ARTEN_BESCHRIEBEN).map(([art, b]) => {
    const felder = Object.entries(felderVon(b!))
      .map(([feld, regel]) => (regel === 'pflicht' ? `${feld} (Pflicht)` : feld))
      .join(', ')
    return `\`${art}\` (${b!.bezeichnung}): ${felder}`
  })
  const offen = ARTEN.filter(a => !ARTEN_BESCHRIEBEN[a]).map(a => `\`${a}\``)
  return `Arten und ihre Felder: ${beschrieben.join('; ')}. `
    + `Noch nicht angenommen (abgelehnt): ${offen.join(', ')}.`
}

// ---------------------------------------------------------------------------
// Prüfungen
// ---------------------------------------------------------------------------

/**
 * Alle Prüfungen mit Namen und Zweck. Der Name steht in jeder Fehlermeldung an Claude
 * und im Namen ihres Tests.
 */
export const PRUEFUNGEN = {
  // Ohne Art, Titel, Status und Urheber ist ein Eintrag nicht lesbar und nicht
  // einzuordnen; ein geleertes Pflichtfeld wäre derselbe Fehler in einer späteren Fassung.
  'feld.pflicht': 'Ein Pflichtfeld der Art fehlt beim Anlegen oder wird mit null geleert.',
  // Ein vertipptes Feld würde sonst still verworfen, und die Änderung, die Claude
  // meinte, fehlte in der neuen Fassung, ohne dass es jemand merkt.
  'feld.unbekannt': 'Ein Feld, das es im Schreib-Tool nicht gibt.',
  // Ein Feld, das zur Art nicht passt, würde nirgends angezeigt und nie geprüft.
  'feld.nicht-erlaubt': 'Ein Feld, das die Art nicht trägt.',
  // Status und Urheber sind feste Wertelisten, die Woche ist sortierbar `YYYY-Www`, und
  // ein Titel mit Zeilenumbruch zerlegte die Kopfzeile im Lieferformat.
  'feld.format': 'Ein Wert außerhalb seiner Form oder Werteliste.',
  // Ein Tippfehler in der Art soll abgelehnt werden, statt still als freier Eintrag zu
  // landen (Spec #94). Für alles außerhalb des Kerns gibt es `thema`.
  'art.unbekannt': 'Eine Art, die es nicht gibt.',
  // Das Enum ist vollständig, die Prüfregeln kommen Art für Art (#90, #91). Bis dahin
  // wäre ein Eintrag einer solchen Art ungeprüft.
  'art.noch-nicht-unterstuetzt': 'Eine Art, die das Trainingsbuch noch nicht annimmt.',
  // Die Art ist fest (Glossar *Eintrag*): Wird aus einer Beobachtung eine Regel, entsteht
  // ein neuer Eintrag, und der alte wird erledigt. Sonst verlöre die Fassung ihre Bedeutung.
  'art.unveraenderlich': 'Die Art eines bestehenden Eintrags soll geändert werden.',
  // Regeln stehen immer in den Grundlagen (Glossar *Regel*). Eine Regel je Woche ist
  // genau die Kopie, aus der in #71 widersprüchliche Varianten entstanden.
  'regel.ohne-woche': 'Eine Regel mit Woche.',
  // Ab der zweiten Fassung zeigt das Warum, ob ein Wegfall gewollt war (ADR-0010).
  'warum.pflicht': 'Eine neue Fassung ohne Warum.',
  // Eine ID, die es nicht gibt oder die einem anderen Athleten gehört. Beides klingt
  // gleich, damit niemand an der Meldung fremde IDs erkennt.
  'id.unbekannt': 'Eine ID, die dieser Athlet nicht hat.',
  // Zwei Fassungen desselben Eintrags in einem Aufruf hätten keine Reihenfolge und
  // dasselbe Warum.
  'id.einmal-je-aufruf': 'Dieselbe ID mehrmals in einem Aufruf.',
  // Gleiche Art, gleicher Titel, gleiche Woche wie ein nicht verworfener Eintrag: fast
  // immer eine Wiederholung, etwa nach einem Timeout, der doch gespeichert hatte.
  'eintrag.duplikat': 'Ein neuer Eintrag, den es schon gibt.',
  // Ein Verweis auf eine ID, die der Athlet nicht hat, zeigte ins Leere.
  'verweis.unbekannt': 'Ein Verweis auf eine ID, die dieser Athlet nicht hat.',
  // Ein Block-Verweis muss auf einen Block zeigen, ein Zielrennen auf ein Rennen.
  'verweis.art': 'Ein Verweis auf einen Eintrag der falschen Art.',
  // Eine Sperre markiert einen widerlegten Fehler (Glossar *Sperre*). An einem geltenden
  // Eintrag hieße sie, Claude solle etwas nicht tun, das gerade gilt.
  'sperre.nur-verworfen': 'Eine Sperre an einem Eintrag, der nicht verworfen ist.',
  // Höchstens zehn: Nur ihr Titel geht ins Verfahren, und eine lange Liste wird nicht
  // mehr befolgt (#71). Claude schlägt dem Athleten dann vor, welche wegfällt.
  'sperre.hoechstens-zehn': 'Mehr als zehn Sperren.',
  // Den Umzug der Legacy-Grundlagen abzuschließen kommt mit #95. Bis dahin hätte der
  // Parameter keine Wirkung, und Claude hielte den Umzug fälschlich für beendet.
  'umzug.noch-nicht-unterstuetzt': 'Der Umzug kann noch nicht abgeschlossen werden.',
} as const
export type PruefName = keyof typeof PRUEFUNGEN

/** Ein Verstoß gegen eine Prüfung, so wie Claude ihn liest. */
export interface Verstoss {
  /** Position in der Liste, 1-basiert. */
  position: number
  /** Die ID des Eintrags, wenn eine übergeben wurde. */
  id?: string
  feld: string
  pruefung: PruefName
  /** Ein Satz: was falsch ist und was zu tun ist. */
  satz: string
}

/** Ein Eintrag des Aufrufs, vorbereitet für die Prüfung. */
export interface Vorhaben {
  /** Position in der Liste, 1-basiert. */
  position: number
  /** Die Eingabe, wie Claude sie geschickt hat. */
  eingabe: Record<string, unknown>
  /** Bei einer übergebenen ID: der Eintrag, wenn er diesem Athleten gehört. */
  bisher?: Eintrag
  /** Der Stand nach diesem Aufruf: der bisherige, überlagert mit der Eingabe. */
  nachher: Partial<Record<Feld, unknown>>
}

const KW_MUSTER = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/

/** Die Form der Felder, die eine eigene haben. */
const FORMATE: Partial<Record<Feld, { gilt: (wert: unknown) => boolean, satz: string }>> = {
  titel: {
    gilt: w => typeof w === 'string' && !/[\r\n]/.test(w),
    satz: 'Der Titel steht in einer Zeile. Schreib ihn ohne Zeilenumbruch und den Rest in `text`.',
  },
  status: {
    gilt: w => (STATUS as readonly unknown[]).includes(w),
    satz: `Erlaubt sind: ${STATUS.join(', ')}.`,
  },
  urheber: {
    gilt: w => (URHEBER as readonly unknown[]).includes(w),
    satz: `Erlaubt sind: ${URHEBER.join(', ')}.`,
  },
  woche: {
    gilt: w => typeof w === 'string' && KW_MUSTER.test(w),
    satz: 'Die Woche hat die Form YYYY-Www, z. B. 2026-W50.',
  },
}

/** Ist ein Wert gesetzt (weder fehlend noch `null` noch leerer Text)? */
function gesetzt(wert: unknown): boolean {
  if (wert === undefined || wert === null) return false
  return typeof wert !== 'string' || wert.trim() !== ''
}

/**
 * Prüft alle Einträge eines Aufrufs gegen die Registry und den Bestand des Athleten.
 * Liefert **alle** Verstöße auf einmal; leer heißt, der Aufruf darf gespeichert werden.
 *
 * `bestand` sind die Einträge des angemeldeten Athleten, nie die eines anderen: Eine
 * fremde ID findet hier nichts und ist damit unbekannt.
 */
export function pruefeAufruf(vorhaben: Vorhaben[], bestand: Eintrag[], umzugAbschliessen: boolean): Verstoss[] {
  const verstoesse: Verstoss[] = []
  const nachId = new Map(bestand.map(e => [e.id, e]))
  const melde = (v: Vorhaben, feld: string, pruefung: PruefName, satz: string) => {
    const id = typeof v.eingabe.id === 'string' ? v.eingabe.id : undefined
    verstoesse.push({ position: v.position, ...(id ? { id } : {}), feld, pruefung, satz })
  }

  if (umzugAbschliessen) {
    melde(
      vorhaben[0] ?? { position: 1, eingabe: {}, nachher: {} },
      'umzug_abgeschlossen',
      'umzug.noch-nicht-unterstuetzt',
      'Den Umzug abzuschließen nimmt das Trainingsbuch noch nicht an. Lass `umzug_abgeschlossen` weg.',
    )
  }

  const gezaehlteIds = new Map<string, number>()
  for (const v of vorhaben) {
    if (typeof v.eingabe.id === 'string') gezaehlteIds.set(v.eingabe.id, (gezaehlteIds.get(v.eingabe.id) ?? 0) + 1)
  }

  for (const v of vorhaben) {
    const { eingabe } = v
    const neu = eingabe.id === undefined

    for (const feld of Object.keys(eingabe)) {
      if (!(EINGABE_FELDER as readonly string[]).includes(feld)) {
        melde(v, feld, 'feld.unbekannt', `Das Feld \`${feld}\` gibt es nicht. Erlaubt sind: ${EINGABE_FELDER.join(', ')}.`)
      }
    }

    if (!neu) {
      const id = String(eingabe.id)
      if (!v.bisher) {
        melde(v, 'id', 'id.unbekannt', `Einen Eintrag ${id} gibt es nicht. Lass \`id\` weg, um einen neuen anzulegen, oder suche die richtige ID mit der Suche.`)
        continue
      }
      if ((gezaehlteIds.get(id) ?? 0) > 1) {
        melde(v, 'id', 'id.einmal-je-aufruf', `${id} steht mehrmals in dieser Liste. Fasse die Änderungen zu einem Eintrag mit einem Warum zusammen.`)
      }
      if (!gesetzt(eingabe.warum)) {
        melde(v, 'warum', 'warum.pflicht', 'Jede Änderung braucht ein kurzes `warum`: Was hat sich geändert und weshalb?')
      }
    }

    // Die Art: bei neuen Einträgen aus der Eingabe, bei bestehenden fest.
    if (v.bisher && eingabe.art !== undefined && eingabe.art !== v.bisher.art) {
      melde(v, 'art', 'art.unveraenderlich', `Die Art von ${v.bisher.id} ist ${v.bisher.art} und bleibt es. Lege einen neuen Eintrag der neuen Art an und setze diesen auf erledigt, mit Verweis im Warum.`)
      continue
    }
    const art = v.bisher?.art ?? eingabe.art
    if (!gesetzt(art)) {
      melde(v, 'art', 'feld.pflicht', 'Ein neuer Eintrag braucht `art`.')
      continue
    }
    if (!istArt(art)) {
      melde(v, 'art', 'art.unbekannt', `Die Art „${String(art)}“ gibt es nicht. Erlaubt sind: ${ARTEN.join(', ')}; für alles außerhalb des Kerns \`thema\`.`)
      continue
    }
    const b = ARTEN_BESCHRIEBEN[art]
    if (!b) {
      melde(v, 'art', 'art.noch-nicht-unterstuetzt', `Die Art ${art} nimmt das Trainingsbuch noch nicht an. Angenommen werden: ${Object.keys(ARTEN_BESCHRIEBEN).join(', ')}.`)
      continue
    }

    const felder = felderVon(b)
    for (const feld of FELDER) {
      const regel = felder[feld]
      const wert = v.nachher[feld]
      if (!regel) {
        // Verboten: nur melden, wenn die Eingabe es setzt (im Bestand steht es nie).
        if (!gesetzt(eingabe[feld]) || eingabe[feld] === false) continue
        const eigene = b.verbotenMit?.[feld]
        if (eigene === 'regel.ohne-woche') {
          melde(v, feld, eigene, 'Eine Regel gilt immer in den Grundlagen, nie für eine Woche. Lass `woche` weg; was nur für diese Woche gilt, ist eine Entscheidung der Woche.')
        }
        else {
          melde(v, feld, 'feld.nicht-erlaubt', `Eine ${b.bezeichnung} trägt kein \`${feld}\`. Ihre Felder: ${Object.keys(felder).join(', ')}.`)
        }
        continue
      }
      if (regel === 'pflicht' && !gesetzt(wert)) {
        melde(v, feld, 'feld.pflicht', `\`${feld}\` ist bei einer ${b.bezeichnung} Pflicht und darf nicht leer sein.`)
        continue
      }
      const format = FORMATE[feld]
      if (format && gesetzt(wert) && !format.gilt(wert)) {
        melde(v, feld, 'feld.format', `„${String(wert)}“ passt nicht. ${format.satz}`)
      }
    }

    for (const [feld, zielArt] of Object.entries(VERWEISE) as [Feld, Art][]) {
      const ziel = eingabe[feld]
      if (!felder[feld] || !gesetzt(ziel)) continue
      const eintrag = nachId.get(String(ziel))
      if (!eintrag) {
        melde(v, feld, 'verweis.unbekannt', `Einen Eintrag ${String(ziel)} gibt es nicht. \`${feld}\` zeigt auf die ID eines Eintrags der Art ${zielArt}.`)
      }
      else if (eintrag.art !== zielArt) {
        melde(v, feld, 'verweis.art', `${eintrag.id} ist ein Eintrag der Art ${eintrag.art}. \`${feld}\` zeigt auf einen Eintrag der Art ${zielArt}.`)
      }
    }

    if (eingabe.sperre === true && v.nachher.status !== 'verworfen') {
      melde(v, 'sperre', 'sperre.nur-verworfen', 'Gesperrt wird nur ein verworfener Eintrag. Setze zugleich `status: verworfen` oder lass die Sperre weg.')
    }
  }

  // Die Prüfungen über den ganzen Bestand sehen nur Einträge, die für sich in Ordnung
  // sind: Ein fehlerhafter würde ohnehin nicht gespeichert, und sein Endzustand ist offen.
  const fehlerhaft = new Set(verstoesse.filter(v => v.feld !== 'umzug_abgeschlossen').map(v => v.position))
  verstoesse.push(...pruefeGesamtbestand(vorhaben.filter(v => !fehlerhaft.has(v.position)), bestand))
  return verstoesse
}

/**
 * Die Prüfungen über den ganzen Bestand nach dem Aufruf: Duplikate und die Zahl der
 * Sperren. `vorhaben` sind nur die für sich fehlerfreien Einträge des Aufrufs; die
 * übrigen bestehenden Einträge gehen mit ihrem bisherigen Stand ein.
 */
function pruefeGesamtbestand(vorhaben: Vorhaben[], bestand: Eintrag[]): Verstoss[] {
  const verstoesse: Verstoss[] = []

  // Der Endzustand: bestehende Einträge, überlagert mit diesem Aufruf, dazu die neuen.
  type Endstand = { art: string, titel: unknown, woche: unknown, status: unknown, sperre: unknown, wer: string, v?: Vorhaben }
  const geaendert = new Map(vorhaben.filter(v => v.bisher).map(v => [v.bisher!.id, v]))
  const ende: Endstand[] = bestand.map((e) => {
    const v = geaendert.get(e.id)
    const s = v ? v.nachher : e.stand
    return { art: e.art, titel: s.titel, woche: s.woche, status: s.status, sperre: s.sperre, wer: e.id, v }
  })
  for (const v of vorhaben.filter(v => !v.bisher)) {
    const s = v.nachher
    ende.push({ art: String(v.eingabe.art), titel: s.titel, woche: s.woche, status: s.status, sperre: s.sperre, wer: `Eintrag ${v.position} dieser Liste`, v })
  }

  // eintrag.duplikat: gleiche Art, gleicher Titel, gleiche Woche (beide leer zählt als
  // gleich), beide nicht verworfen. Gemeldet wird nur am neuen Eintrag.
  const schluessel = (e: Endstand) => JSON.stringify([e.art, String(e.titel).trim(), e.woche ?? null])
  const erster = new Map<string, Endstand>()
  for (const e of ende) {
    if (e.status === 'verworfen') continue
    const k = schluessel(e)
    const vorher = erster.get(k)
    if (!vorher) {
      erster.set(k, e)
      continue
    }
    if (e.v && !e.v.bisher) {
      verstoesse.push({
        position: e.v.position,
        feld: 'titel',
        pruefung: 'eintrag.duplikat',
        satz: `Diesen Eintrag gibt es schon: ${vorher.wer}. Ändere ihn über seine ID, statt einen zweiten anzulegen.`,
      })
    }
  }

  // sperre.hoechstens-zehn: gezählt über den Endzustand, gemeldet an jedem Eintrag, der
  // in diesem Aufruf neu gesperrt wird.
  const sperren = ende.filter(e => e.sperre === true).length
  if (sperren > HOECHSTENS_SPERREN) {
    for (const v of vorhaben) {
      if (v.nachher.sperre === true && v.bisher?.stand.sperre !== true) {
        verstoesse.push({
          position: v.position,
          ...(v.bisher ? { id: v.bisher.id } : {}),
          feld: 'sperre',
          pruefung: 'sperre.hoechstens-zehn',
          satz: `Höchstens ${HOECHSTENS_SPERREN} Sperren; nach diesem Aufruf wären es ${sperren}. Schlag dem Athleten vor, welche Sperre wegfällt (\`sperre: false\`), und schick dann beides zusammen.`,
        })
      }
    }
  }

  return verstoesse
}
