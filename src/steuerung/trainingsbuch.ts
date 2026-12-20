/**
 * Das Trainingsbuch aus Einträgen mit Fassungen (ADR-0010) für **einen** Athleten:
 * schreiben, suchen und der Anhang der Verfahren (ADR-0012).
 *
 * Hier liegt, was zwischen Registry, Store und Lieferformat geschieht: die Eingabe mit
 * der letzten Fassung überlagern, prüfen lassen, atomar speichern und die Antwort in
 * Markdown setzen. Framework-frei — die Tools in `web/server/utils/mcpServer.ts`
 * reichen nur Argumente durch und die Texte zurück.
 */

import { isoWoche } from '../garmin/isoWoche'
import { BETREIBER_NAME, PRODUKTNAME } from '../produkt'
import { datumInBerlin } from '../zeitzone'
import { artDes, artenMit, beschreibung, FELDER, geltend, gesetzt, istArt, mitSperrenGrenzen, pruefeAufruf, SPERREN_IM_UMZUG, verfahrensform, wocheAusDatum } from './arten'
import type { Art, Eintrag, Feld, Stand, Status, Verstoss, Vorhaben } from './arten'
import { terminVorbei } from './lage'
import { grundlagenMarkdown } from './grundlagenAnhang'
import { gruppiert, kopf, standDatum, stufeHerab } from './lieferformat'
import { SteuerungStore } from './steuerungStore'
import { TrainingsbuchStore } from './trainingsbuchStore'
import { zuKlaeren } from './zuKlaeren'

/**
 * Die Namen der beiden Tools des Trainingsbuchs, an einer Stelle: Die Registrierung in
 * `mcpServer.ts` nimmt sie von hier, und die Texte für Claude nennen sie. Eine Umbenennung
 * ist billig: Ein neuer Chat lädt die Werkzeugliste neu, der Connector muss nicht neu
 * eingerichtet werden (CONTEXT-MAP, Issue #89). Laufende Chats und Texte, die den alten
 * Namen nennen (Verfahren, Erinnerungen der Athleten), bleiben aber beim alten.
 */
export const TOOL_SCHREIBEN = 'save_training_entries'
export const TOOL_SUCHEN = 'search_training_entries'

/** Was das Schreib-Tool zurückgibt: Markdown für Claude, und ob es ein Fehler war. */
export interface SchreibAntwort {
  text: string
  fehler: boolean
}

/** Die Filter der Suche. Alle optional; ohne Filter kommt das ganze Buch. */
export interface Suchfilter {
  art?: Art
  status?: Status
  woche?: string
  block?: string
  /** `YYYY-MM-DD`: nur Einträge mit einer Fassung an diesem Tag oder später. */
  seit?: string
  /** Alle Fassungen je Eintrag mitliefern. */
  fassungen?: boolean
}

/** Leerwert eines Felds: `false` für die Merkmale, sonst `null`. */
const leer = (feld: Feld) => (feld === 'schluessel' || feld === 'sperre' ? false : null)

/**
 * Der Stand nach diesem Aufruf: Was Claude nicht übergibt, kommt aus der letzten
 * Fassung; ein ausdrückliches `null` leert das Feld (Spec #94).
 *
 * Dazu die eine automatische Änderung: Wechselt ein gesperrter Eintrag weg von
 * *verworfen*, ohne dass Claude die Sperre nennt, fällt sie weg (Glossar *Sperre*) — ein
 * geltender Eintrag kann kein gesperrter Fehler sein.
 */
function ueberlagere(bisher: Stand | undefined, eingabe: Record<string, unknown>): { nachher: Record<Feld, unknown>, sperreAufgehoben: boolean } {
  const nachher = {} as Record<Feld, unknown>
  for (const feld of FELDER) {
    const wert = eingabe[feld]
    if (wert === undefined) nachher[feld] = bisher ? bisher[feld] : leer(feld)
    else if (wert === null || wert === '') nachher[feld] = leer(feld)
    else nachher[feld] = typeof wert === 'string' && feld === 'titel' ? wert.trim() : wert
  }
  const sperreAufgehoben = bisher?.sperre === true && eingabe.sperre === undefined && nachher.status !== 'verworfen'
  if (sperreAufgehoben) nachher.sperre = false
  return { nachher, sperreAufgehoben }
}

/** Die Fehlerantwort: alle Verstöße, je mit Eintrag, Feld, Prüfung und Satz. */
function fehlerText(verstoesse: Verstoss[]): string {
  const zeilen = [...verstoesse]
    .sort((a, b) => a.position - b.position)
    .map(v => `- Eintrag ${v.position}${v.id ? ` (${v.id})` : ''} · Feld \`${v.feld}\` · ${v.pruefung}: ${v.satz}`)
  const anzahl = verstoesse.length === 1 ? '1 Verstoß' : `${verstoesse.length} Verstöße`
  return `Nichts gespeichert: ${anzahl}. Kein Eintrag dieses Aufrufs ist gespeichert. `
    + `Korrigiere die genannten Einträge und schicke die ganze Liste noch einmal.\n\n${zeilen.join('\n')}`
}

/**
 * Das Datum (`YYYY-MM-DD`) einer Aktivität des Athleten im Archiv, `null`, wenn sie dort
 * nicht liegt. Kommt von außen, weil das Archiv dem Garmin-Kontext gehört (ADR-0013).
 */
export type AktivitaetDatum = (id: number) => Promise<string | null>

export class Trainingsbuch {
  private readonly store: TrainingsbuchStore
  private readonly legacy: SteuerungStore

  constructor(
    db: D1Database,
    private readonly userId: string,
    private readonly jetzt: () => Date = () => new Date(),
    // Ohne Archiv liegt keine Aktivität darin: Eine Bewertung wird dann abgelehnt.
    private readonly aktivitaetDatum: AktivitaetDatum = async () => null,
    // Wer in *Vertretung* schreibt; jede Fassung dieses Buchs trägt ihn dann.
    private readonly vertreter: string | null = null,
  ) {
    this.store = new TrainingsbuchStore(db)
    this.legacy = new SteuerungStore(db)
  }

  /**
   * Speichert eine Liste von Einträgen atomar: ohne `id` anlegen, mit `id` eine neue
   * Fassung. Bei einem Verstoß speichert der Aufruf nichts und nennt alle Verstöße.
   * Mit `umzugAbschliessen` schließt derselbe Aufruf den Umzug ab (ADR-0014); dann darf
   * die Liste leer sein.
   */
  async schreibe(
    eintraege: Record<string, unknown>[],
    { umzugAbschliessen = false }: { umzugAbschliessen?: boolean } = {},
  ): Promise<SchreibAntwort> {
    if (eintraege.length === 0 && !umzugAbschliessen) {
      return { text: 'Nichts gespeichert: Die Liste `eintraege` ist leer. Schick mindestens einen Eintrag.', fehler: true }
    }
    const bestand = await this.store.eintraege(this.userId)
    const nachId = new Map(bestand.map(e => [e.id, e]))

    const aufgehoben: Eintrag[] = []
    const vorhaben: Vorhaben[] = eintraege.map((eingabe, i) => {
      const bisher = typeof eingabe.id === 'string' ? nachId.get(eingabe.id) : undefined
      const { nachher, sperreAufgehoben } = ueberlagere(bisher?.stand, eingabe)
      if (sperreAufgehoben && bisher) aufgehoben.push(bisher)
      const v: Vorhaben = { position: i + 1, eingabe, ...(bisher ? { bisher } : {}), nachher }
      // Bei Tag und Meldung setzt der Server die Woche aus dem Datum, auch wenn ein Tag auf
      // ein anderes Datum wandert. Eine mitgeschickte Woche bleibt stehen, damit die
      // Prüfung `woche.aus-datum` sie mit dem Datum vergleichen kann.
      const art = artDes(v)
      const abgeleitet = istArt(art) ? wocheAusDatum(art, nachher.datum) : null
      if (abgeleitet && !gesetzt(eingabe.woche)) nachher.woche = abgeleitet
      return v
    })

    // Bei der Bewertung setzt der Server Datum und Woche aus der Aktivität im Archiv, bei
    // jeder Fassung neu: Wandert sie auf eine andere Aktivität, wandert sie mit.
    await Promise.all(vorhaben.map(async (v) => {
      const art = artDes(v)
      if (!istArt(art) || !beschreibung(art).datumAusAktivitaet) return
      const id = v.nachher.aktivitaet_id
      if (!Number.isInteger(id) || (id as number) <= 0) return
      const datum = await this.aktivitaetDatum(id as number)
      v.aktivitaetDatum = datum
      if (datum) {
        v.nachher.datum = datum
        v.nachher.woche = isoWoche(datum)
      }
    }))

    const verstoesse = pruefeAufruf(vorhaben, bestand)
    if (verstoesse.length > 0) return { text: fehlerText(verstoesse), fehler: true }

    const zeitpunkt = this.jetzt().toISOString()
    const warum = (v: Vorhaben) => (gesetzt(v.eingabe.warum) ? String(v.eingabe.warum).trim() : null)
    const neu = vorhaben.filter(v => !v.bisher)
    const neueIds = await this.store.speichere(this.userId, {
      neu: neu.map(v => ({ art: artDes(v) as Art, stand: v.nachher as unknown as Stand, warum: warum(v) })),
      fassungen: vorhaben.filter(v => v.bisher).map(v => ({ id: v.bisher!.id, stand: v.nachher as unknown as Stand, warum: warum(v)! })),
    }, zeitpunkt, { umzugAbschliessen, vertreter: this.vertreter })

    // Die Antwort in der Reihenfolge der Liste, mit den neuen IDs.
    const ids = new Map(neu.map((v, i) => [v, neueIds[i]!]))
    const gespeichert: Eintrag[] = vorhaben.map(v => ({
      id: v.bisher?.id ?? ids.get(v)!,
      nr: v.bisher?.nr ?? 0,
      // Geprüft: Jede Art dieses Aufrufs steht im Enum.
      art: artDes(v) as Art,
      stand: v.nachher as unknown as Stand,
      zeitpunkt,
    }))

    const teile = [
      `Gespeichert: ${gespeichert.length === 1 ? '1 Eintrag' : `${gespeichert.length} Einträge`}.`,
      ...gespeichert.map(e => kopf(e)),
    ]
    if (umzugAbschliessen) {
      teile.push('Umzug abgeschlossen: Die Verfahren liefern ab jetzt die neuen Grundlagen. Die alten bleiben mit '
        + '`get_training_foundations` und `legacy: true` abrufbar.')
    }
    for (const e of aufgehoben) {
      teile.push(`Sperre an ${e.id} aufgehoben: „${e.stand.titel}“ ist nicht mehr verworfen und damit kein gesperrter Fehler mehr.`)
    }
    return { text: teile.join('\n\n'), fehler: false }
  }

  /** Sucht im Buch des Athleten und liefert die Treffer im Lieferformat. */
  async suche(filter: Suchfilter): Promise<string> {
    const eintraege = await this.store.eintraege(this.userId)
    const fassungen = filter.seit || filter.fassungen ? await this.store.fassungen(this.userId) : undefined

    const treffer = eintraege.filter(e =>
      (!filter.art || e.art === filter.art)
      && (!filter.status || e.stand.status === filter.status)
      && (!filter.woche || e.stand.woche === filter.woche)
      && (!filter.block || e.stand.block === filter.block)
      && (!filter.seit || (fassungen?.get(e.id) ?? []).some(f => standDatum(f.zeitpunkt) >= filter.seit!)),
    )

    if (treffer.length === 0) return 'Keine Einträge gefunden, die zu dieser Suche passen.'
    const anzahl = treffer.length === 1 ? '1 Eintrag' : `${treffer.length} Einträge`
    return `# Trainingsbuch: ${anzahl}\n\n${gruppiert(treffer, filter.fassungen ? fassungen : undefined)}`
  }

  /**
   * Hat der Athlet Grundlagen aus Einträgen: mindestens einen Eintrag ohne Woche, der
   * nicht verworfen ist? Daran hängen `get_training_foundations` (Einträge statt des alten
   * Markdowns) und der Schritt „Einstieg“ der Einrichtung, der ab #90 Einträge schreibt.
   */
  async hatGrundlagen(): Promise<boolean> {
    const eintraege = await this.store.eintraege(this.userId)
    return eintraege.some(e => e.stand.woche === null && e.stand.status !== 'verworfen')
  }

  /**
   * Läuft der Umzug noch? Ja, solange Grundlagen im alten Format vorliegen und Claude den
   * Umzug nicht ausdrücklich abgeschlossen hat (ADR-0014). Schon angelegte Einträge ändern
   * daran nichts: Ein abgebrochener Umzug wird fortgesetzt.
   */
  async imUmzug(): Promise<boolean> {
    const [legacy, abgeschlossen] = await Promise.all([
      this.legacy.getPlan(this.userId),
      this.store.umzugAbgeschlossen(this.userId),
    ])
    return legacy.trim() !== '' && !abgeschlossen
  }

  /** Die Grundlagen im alten Format, unverändert; leer, wenn es keine gibt. */
  async legacyGrundlagen(): Promise<string> {
    return this.legacy.getPlan(this.userId)
  }

  /**
   * Der Anhang von `get_playbook`. Im Umzug: die Umzugsanleitung, die alten Wochen, die
   * schon angelegten Einträge und die alten Grundlagen (`umzugsAnhang`). Sonst die
   * geltenden Grundlagen, kompakt (`grundlagenAnhang`, Nachtrag #112 zu ADR-0012).
   * `null`, wenn es nichts anzuhängen gibt.
   */
  async verfahrensAnhang(umzugsanleitung: string): Promise<string | null> {
    return (await this.imUmzug()) ? this.umzugsAnhang(umzugsanleitung) : this.grundlagenAnhang(true)
  }

  /**
   * Was `get_training_foundations` liefert. Nach dem Umzug die geltenden Grundlagen, alle
   * ganz. Im Umzug nur, was der Prüfschritt braucht (`umzugsPruefung`): Anleitung und
   * alte Grundlagen hat Claude dann schon aus `get_playbook`, sie noch einmal zu
   * schicken, kostete in der dritten Abnahme rund 50 KB und versteckte die Prüfliste.
   * `umzug` sagt dem Tool, welche Form es ist; `text` ist nach dem Umzug `null`, wenn es
   * keine geltenden Grundlagen gibt.
   */
  async grundlagenGanz(): Promise<{ umzug: true, text: string } | { umzug: false, text: string | null }> {
    return (await this.imUmzug())
      ? { umzug: true, text: await this.umzugsPruefung() }
      : { umzug: false, text: await this.grundlagenAnhang(false) }
  }

  /**
   * Der Anhang im Umzug (Spec #94, Issue #95): zuerst, was zu tun ist, dann die Anleitung,
   * die alten Wochen (neueste zuerst; welche Claude liest, sagt die Anleitung), die
   * Prüfliste, die Einträge, die ein früherer Chat schon angelegt hat — alle ohne Woche,
   * auch verworfene, damit ein fortgesetzter Umzug sieht, welche Stufe fertig ist —, und
   * am Ende die alten Grundlagen. In der Anleitung stehen Platzhalter für Betreiber und
   * Produkt und die Grenzen der Sperren, damit sie nicht an zwei Stellen gepflegt werden.
   */
  private async umzugsAnhang(umzugsanleitung: string): Promise<string> {
    const [legacy, wochen, eintraege] = await Promise.all([
      this.legacy.getPlan(this.userId),
      this.legacy.listWochen(this.userId),
      this.store.eintraege(this.userId),
    ])
    const angelegt = eintraege.filter(e => e.stand.woche === null)
    const neuesteZuerst = [...wochen].sort().reverse()
    return [
      '# Trainingsbuch: Umzug der Grundlagen',
      'Die Grundlagen dieses Athleten stehen noch im alten Format. Bevor du mit ihnen weiterarbeitest, '
      + 'ziehst du sie nach der Umzugsanleitung unten in Einträge um. Das hat Vorrang: Eine Frage des '
      + 'Athleten beantwortest du vorher kurz und nur lesend, geschrieben wird erst nach dem Abschluss.',
      mitSperrenGrenzen(umzugsanleitung.trim().replaceAll('{BETREIBER}', BETREIBER_NAME).replaceAll('{PRODUKT}', PRODUKTNAME)),
      '## Alte Wochen',
      neuesteZuerst.length > 0
        ? `Im alten Format, die neueste zuerst: ${neuesteZuerst.join(', ')}. Welche du liest, sagt Schritt 2 der Vorbereitung.`
        : 'Es gibt keine Wochen im alten Format.',
      ...(angelegt.length > 0 ? ['## Vor dem Abschluss prüfen', pruefliste(angelegt)] : []),
      '## Schon angelegte Einträge',
      angelegt.length > 0
        ? `Ein früherer Chat hat schon ${angelegt.length === 1 ? 'einen Eintrag' : `${angelegt.length} Einträge`} angelegt. `
          + 'Mach bei der ersten Stufe weiter, die hier noch fehlt; Vorhandenes änderst du über die ID.\n\n'
          + eintraegeAmStueck(angelegt)
        : 'Noch keine. Der Umzug beginnt mit Stufe 1.',
      '## Alte Grundlagen',
      stufeHerab(legacy.trim()),
    ].join('\n\n')
  }

  /**
   * Der Prüfschritt des Umzugs (Stufe 7 in `umzug.md`): die Prüfliste und darunter alle
   * angelegten Einträge am Stück, sonst nichts.
   */
  private async umzugsPruefung(): Promise<string> {
    const angelegt = (await this.store.eintraege(this.userId)).filter(e => e.stand.woche === null)
    return [
      '# Trainingsbuch: Umzug prüfen',
      'Der Umzug läuft noch. Hier stehen nur die Prüfliste und die angelegten Einträge; die Anleitung '
      + 'bringt get_playbook, die alten Grundlagen get_training_foundations mit `legacy: true`.',
      ...(angelegt.length > 0
        ? ['## Vor dem Abschluss prüfen', pruefliste(angelegt), '## Angelegte Einträge', eintraegeAmStueck(angelegt)]
        : ['Noch ist kein Eintrag angelegt. Der Umzug beginnt mit Stufe 1.']),
    ].join('\n\n')
  }

  /**
   * Der Anhang nach dem Umzug (ADR-0012), in dieser Reihenfolge: *Zu klären* (fehlt, wenn
   * nichts zu klären ist), die geltenden Grundlagen — Einträge ohne Woche, aktiv oder
   * vorgeschlagen, nur Arten, die ins Verfahren gehören, kompakt oder ganz
   * (`grundlagenMarkdown`) — und die Titel der Sperren. `null`, wenn es nichts davon gibt.
   */
  private async grundlagenAnhang(kompakt: boolean): Promise<string | null> {
    const [eintraege, fassungen] = await Promise.all([
      this.store.eintraege(this.userId),
      this.store.fassungen(this.userId),
    ])
    const heute = datumInBerlin(this.jetzt())
    // Ein vergangener Termin fällt ohne Zutun heraus, wie Erledigtes (Glossar *Termin*).
    const grundlagen = eintraege.filter(e =>
      e.stand.woche === null
      && geltend(e)
      && verfahrensform(e.art) !== false
      && !terminVorbei(e, heute),
    )
    // Gemessen wird immer die kompakte Form, wie sie in get_playbook steht: auch
    // get_training_foundations nennt so dieselbe Länge (Glossar *Aufräumen*).
    const kompaktGrundlagen = grundlagen.length > 0 ? grundlagenMarkdown(grundlagen, { heute, kompakt: true }) : ''
    const klaeren = zuKlaeren(eintraege, fassungen, heute, { grundlagenZeichen: kompaktGrundlagen.length })
    const sperren = eintraege.filter(e => e.stand.sperre)
    if (klaeren.length === 0 && grundlagen.length === 0 && sperren.length === 0) return null

    const teile = [
      '# Trainingsbuch: Grundlagen dieses Athleten',
      'Die geltenden Einträge ohne Woche (aktiv und vorgeschlagen), im Format von '
      + `${TOOL_SCHREIBEN}; Erledigtes und Verworfenes findet ${TOOL_SUCHEN}. `
      + (kompakt ? KOMPAKT_SATZ : 'Alle stehen ganz da.')
      + ' Blöcke und Termine tragen ihre Lage ab heute: läuft, kommt oder vorbei.',
    ]
    if (klaeren.length > 0) {
      teile.push(
        '## Zu klären',
        'Was im Trainingsbuch liegen geblieben ist. Sprich in jedem Trainingschat höchstens drei Punkte an, '
        + 'als kurze nummerierte Liste am Ende deiner Antwort, nur was der Athlet jetzt beantworten kann, '
        + 'und schreib erst, wenn er geantwortet hat:\n'
        + klaeren.map(z => `- ${z}`).join('\n'),
      )
    }
    if (grundlagen.length > 0) teile.push(kompakt ? kompaktGrundlagen : grundlagenMarkdown(grundlagen, { heute, kompakt }))
    if (sperren.length > 0) {
      teile.push(
        '## Sperren',
        'Widerlegte Fehler, die du nicht wiederholst:\n'
        + sperren.map(e => `- ${e.stand.titel}`).join('\n'),
      )
    }
    return teile.join('\n\n')
  }
}

/**
 * Was in der kompakten Verfahrensantwort ganz steht und wo der Rest ist (Nachtrag #112 zu
 * ADR-0012). Die Arten kommen aus der Registry, nicht aus einer Liste hier.
 */
const KOMPAKT_SATZ = `Ganz stehen ${artenMit(b => b.imVerfahren === 'voll')} da, `
  + `dazu ${artenMit(b => b.imVerfahren === 'voll-solange-laufend')}, solange er läuft. `
  + 'Alles andere steht als eine Zeile mit Titel, ID und Anfang des Texts; den ganzen Text liefert '
  + `${TOOL_SUCHEN} (etwa mit \`art\`) oder get_training_foundations.`

/** Die angelegten Einträge des Umzugs nach Gruppen, eine Ebene tiefer als ihre Überschrift. */
function eintraegeAmStueck(angelegt: Eintrag[]): string {
  return gruppiert(angelegt).replace(/^## /gm, '### ').replace(/^### (?=[^\n]*\nid: )/gm, '#### ')
}

/**
 * Die Prüfliste vor dem Abschluss des Umzugs (Nachtrag zu #110). Stufe für Stufe sieht
 * Claude die Grundlagen nie am Stück; hier steht das Ganze darunter, deshalb hier der
 * Prüfauftrag. Die Zahl der Sperren rechnet der Server, die Doppelungen sieht nur Claude.
 */
function pruefliste(angelegt: Eintrag[]): string {
  const sperren = angelegt.filter(e => e.stand.sperre).length
  const stand = `${sperren === 1 ? 'Eine Sperre' : `${sperren} Sperren`} angelegt, beim Umzug höchstens ${SPERREN_IM_UMZUG}.`
  return [
    'Bevor du `umzug_abgeschlossen: true` setzt, lies die Einträge unten am Stück und prüfe sie gegen die Umzugsanleitung:',
    '- **Doppelungen** nach „Jede Aussage nur einmal“.',
    '- **Sperren** nach Stufe 5: keine, die nur verneint, was eine Regel oder das Profil schon sagt, '
    + 'außer der Fehler ist trotz der Regel wiederholt passiert (mindestens zweimal).',
    `- **Anzahl:** ${sperren > SPERREN_IM_UMZUG ? `${stand} Nimm bei den schwächsten die Sperre zurück.` : stand}`,
    'Korrekturen und `umzug_abgeschlossen: true` schickst du in einem Schreibaufruf.',
  ].join('\n')
}
