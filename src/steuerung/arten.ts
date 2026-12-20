/**
 * Die Art-Registry des Trainingsbuchs (ADR-0015): die **einzige** Stelle, an der steht,
 * welche Arten es gibt und was für sie gilt.
 *
 * Aus ihr lesen die Prüfung im Schreib-Tool (`pruefeAufruf`), das Eingabeschema und
 * der Teil der Beschreibung des Schreib-Tools, der Felder je Art nennt
 * (`ARTEN`, `STATUS`, `URHEBER`, `beschreibeArten`), Gruppierung und Reihenfolge im
 * Lieferformat und im Anhang der Verfahren (`lieferGruppe`), der Platz in der Woche
 * (`woche.ts` liest `inDerWoche` und `inSpaeterenWochen`) sowie *Zu klären*
 * (`zuKlaeren.ts` liest, welche Hinweise an einer Art hängen). Niemand sonst hält eine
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

import { isoWoche, istKalenderwoche } from '../garmin/isoWoche'

/**
 * Alle Arten, die das Schreib-Tool im Schema anbietet: die Kern-Arten der Grundlagen,
 * die der Woche und `thema` für alles außerhalb des Kerns. Das Enum ist von Anfang an
 * vollständig, damit sich das Tool-Schema nicht mit jedem Ticket ändert — eine
 * geänderte Werkzeugliste sieht ein Athlet erst in einem neuen Chat (der Connector
 * muss dafür nicht neu eingerichtet werden, CONTEXT-MAP, Issue #89).
 * Seit #96 ist jede Art in `ARTEN_BESCHRIEBEN` beschrieben; der Typ erzwingt das.
 */
export const ARTEN = [
  // Grundlagen
  'konfiguration',
  'profil',
  'form',
  'baseline',
  'rennen',
  'block',
  'termin',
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
  'bis',
  'aktivitaet_id',
  'block',
  'von_kw',
  'bis_kw',
  'zielrennen',
  'distanz_km',
  'zielzeit',
  'ergebnis',
  'aufgeraeumt',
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
  /** Letzter Tag eines Termins, `YYYY-MM-DD`; fehlt er, ist es nur `datum`. */
  bis: string | null
  aktivitaet_id: number | null
  block: string | null
  von_kw: string | null
  bis_kw: string | null
  zielrennen: string | null
  /** Distanz eines Rennens in km. */
  distanz_km: number | null
  /** Zielzeit eines Rennens, `H:MM:SS` oder `M:SS`: die Marke selbst, „unter“ oder „ca.“ steht im Text. */
  zielzeit: string | null
  /** Ergebnis eines gelaufenen Rennens, `H:MM:SS` oder `M:SS`. */
  ergebnis: string | null
  /** Der Tag des letzten *Aufräumens*, `YYYY-MM-DD`; nur an der Konfiguration. */
  aufgeraeumt: string | null
  schluessel: boolean
  sperre: boolean
}

/** Ein Eintrag des Athleten mit seinem gültigen Stand (der neuesten Fassung). */
export interface Eintrag {
  id: string
  /** Fortlaufende Nummer je Athlet: die Reihenfolge des Anlegens. */
  nr: number
  art: Art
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
  /**
   * Der Operator, der diese Fassung in *Vertretung* geschrieben hat; `null`, wenn der
   * Athlet selbst am Chat saß. Gehört an die Fassung, nicht an den Stand: Er wird in die
   * nächste Fassung nicht übernommen.
   */
  vertreter: string | null
}

/** Wie ein Feld bei einer Art vorkommt. Fehlt es in `felder`, ist es verboten. */
type Feldregel = 'pflicht' | 'erlaubt'

/** Was für eine Art gilt. */
export interface ArtBeschreibung {
  /** Wie die Art am Nutzer heißt (Singular). */
  bezeichnung: string
  /**
   * Was die Art ist, für die Beschreibung des Schreib-Tools: höchstens etwa 60 Zeichen,
   * wo nötig mit der Abgrenzung zur Nachbar-Art. Die Beschreibung steht in jedem
   * Gespräch im Kontext, auch in der Free-Version, deshalb lieber knapp als vollständig
   * (Issue #112). Was die Art ausführlich bedeutet, steht im Glossar.
   */
  bedeutung: string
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
  /**
   * Ob und wie ein geltender Eintrag ohne Woche im Anhang der Verfahren steht (ADR-0012,
   * Nachtrag #112): `voll` mit ganzem Text, `kompakt` als eine Zeile (ID, Titel, erste
   * Zeile des Texts; den Rest liefert die Suche), `voll-solange-laufend` voll nur,
   * solange er läuft (Block), sonst kompakt. `false`: nicht im Anhang.
   * `get_training_foundations` liefert alles voll.
   */
  imVerfahren: Verfahrensform | false
  /**
   * Höchstens so viele nicht verworfene Einträge dieser Art, gezählt je Woche — bei
   * Arten ohne Woche also je Athlet — oder je Datum, wenn `hoechstensJe` das sagt
   * (`art.obergrenze`). Auch ein *erledigter* Eintrag zählt: Ein neuer Stand ist eine
   * neue Fassung desselben Eintrags, kein zweiter (Glossar *Art*). Fehlt: keine Obergrenze.
   */
  hoechstens?: number
  /** Worüber `hoechstens` zählt. Fehlt: je Woche. */
  hoechstensJe?: 'woche' | 'datum' | 'aktivitaet'
  /**
   * Die Woche ergibt sich aus dem Datum: Der Server setzt sie selbst, eine mitgeschickte
   * Woche muss dazu passen (`woche.aus-datum`). Zugleich gehört das Datum hier zur
   * Adresse des Eintrags in der Woche, deshalb zählt es auch beim Duplikat-Schutz mit.
   */
  wocheAusDatum?: boolean
  /**
   * Der Eintrag ist ein Zeitraum in Tagen, `datum` bis `bis` (fehlt `bis`: ein Tag). Seine
   * Lage (läuft, kommt, vorbei) wird daraus abgeleitet (`lage.ts`): Vorbei fällt er ohne
   * Zutun aus dem Anhang der Verfahren, und `get_week` zeigt ihn im Kopf jeder Woche, die
   * er berührt.
   */
  zeitraumInTagen?: boolean
  /** `datum` ist ein Zeitpunkt (`YYYY-MM-DDTHH:MM`); das Datum allein ist auch erlaubt. */
  datumMitUhrzeit?: boolean
  /**
   * Datum und Woche setzt der Server aus der Aktivität im Archiv (`aktivitaet_id`), Claude
   * schickt sie nicht mit. Liegt die Aktivität nicht im Archiv, wird abgelehnt
   * (`aktivitaet.im-archiv`). Das Datum bleibt am Eintrag stehen, damit er auch dann
   * unter seinem Tag erscheint, wenn es die Aktivität später nicht mehr gibt.
   */
  datumAusAktivitaet?: boolean
  /**
   * Ein Eintrag dieser Art unter einer Aktivität heißt: Sie ist besprochen. Ein Tag mit
   * Schlüsseleinheit, an dem keine Aktivität einen solchen Eintrag hat, ist in der Woche
   * als „noch nicht besprochen“ markiert (Glossar *Schlüsseleinheit*).
   */
  bespricht?: boolean
  /**
   * Wo ein Eintrag dieser Art in der Woche steht (`woche.ts`): `kopf` über den Tagen,
   * `tag` als das Soll seines Datums, `unter-aktivitaet` unter seiner Aktivität — ohne
   * `aktivitaet_id` oder wenn es die Aktivität nicht mehr gibt, unter dem Tag seines
   * Datums. Fehlt: bei den übrigen Einträgen der Woche, gruppiert wie im Lieferformat.
   */
  inDerWoche?: 'kopf' | 'tag' | 'unter-aktivitaet'
  /**
   * Ein aktiver Eintrag dieser Art aus einer früheren Woche erscheint in jeder späteren
   * Woche, mit seiner Herkunftswoche — statt in die nächste Woche abgeschrieben zu werden.
   */
  inSpaeterenWochen?: boolean
  /**
   * Der Status eines Eintrags dieser Art ist der Status seiner Woche (Glossar *Wochenkopf*):
   * Sein Titel steht über der Woche auf Startseite und Körperdaten (`grundlagen.ts`).
   */
  traegtWochenstatus?: boolean
  /**
   * Was *Zu klären* an Einträgen dieser Art prüft (ADR-0015). Die Hinweise selbst rechnet
   * `zuKlaeren.ts`; hier steht nur, welche an welcher Art hängen. Der Hinweis auf lange
   * Vorgeschlagenes gilt für jede Art und steht deshalb nicht hier.
   */
  zuKlaeren?: ZuKlaerenHinweis
  /**
   * Status-Sonderfall: Nach der ersten Fassung ist nur noch dieser Status möglich, und
   * sonst ändert sich nichts (`meldung.nur-verwerfen`). Fehlt: jeder Übergang ist erlaubt.
   */
  nachErsterFassungNur?: Status
}

/** Wie ein Eintrag im Anhang der Verfahren steht (`ArtBeschreibung.imVerfahren`). */
export type Verfahrensform = 'voll' | 'kompakt' | 'voll-solange-laufend'

/**
 * Die Hinweise unter *Zu klären*, die an einer Art hängen: ein vorbeigegangener Block mit
 * noch geltenden Einträgen, ein gelaufenes Rennen ohne Ergebnis, eine vergangene
 * Woche, deren Wochenkopf nicht erledigt ist.
 */
export type ZuKlaerenHinweis = 'block-vorbei' | 'rennen-gelaufen' | 'woche-offen'

/** Was jede Art trägt: Titel in einer Zeile, Status und Urheber Pflicht, Text frei. */
const GRUNDFELDER = { titel: 'pflicht', text: 'erlaubt', status: 'pflicht', urheber: 'pflicht' } as const

/**
 * Die Beschreibungen aller Arten. Eine neue Art im Enum ohne Beschreibung hier lässt die
 * Typprüfung scheitern, statt ungeprüft angenommen zu werden.
 */
export const ARTEN_BESCHRIEBEN: Record<Art, ArtBeschreibung> = {
  /**
   * Konfiguration: wie dieser Athlet arbeitet (Coach ja/nein und woher der Plan kommt,
   * Zielrennen, Nebenrennen). Höchstens eine: Das Verfahren folgt ihr, zwei widersprüchliche
   * Konfigurationen ließen offen, welcher. Keine Woche und kein Block, sie gilt, bis sie
   * sich ändert — dann als neue Fassung. Sie trägt den Tag des letzten *Aufräumens*
   * (`aufgeraeumt`), aus dem *Zu klären* rechnet, wann das nächste fällig ist.
   */
  konfiguration: {
    bezeichnung: 'Konfiguration',
    bedeutung: 'Coach ja/nein, Planquelle, Ziel- und Nebenrennen',
    gruppe: 'Konfiguration',
    reihenfolge: 10,
    felder: { ...GRUNDFELDER, aufgeraeumt: 'erlaubt' },
    sperrbar: false,
    imVerfahren: 'voll',
    hoechstens: 1,
  },
  /**
   * Profil: Rahmen, Verfügbarkeit, Historie des Athleten. Höchstens eines, aus demselben
   * Grund wie die Konfiguration: Ein zweites Profil wäre eine Kopie, die auseinanderläuft.
   */
  profil: {
    bezeichnung: 'Profil',
    bedeutung: 'Rahmen, Verfügbarkeit, Historie, frühere Verletzungen',
    gruppe: 'Profil',
    reihenfolge: 20,
    felder: GRUNDFELDER,
    sperrbar: false,
    imVerfahren: 'voll',
    hoechstens: 1,
  },
  /**
   * Form: der aktuelle Leistungsstand. Höchstens eine — eine neue Form ist eine neue
   * Fassung der Form (Spec #94), ihr Verlauf steht in den Fassungen statt in einer
   * Messwert-Tabelle (ADR-0010).
   */
  form: {
    bezeichnung: 'Form',
    bedeutung: 'Leistungsstand mit Messungen und Paces, kein Thema',
    gruppe: 'Form',
    reihenfolge: 30,
    felder: GRUNDFELDER,
    sperrbar: false,
    imVerfahren: 'voll',
    hoechstens: 1,
  },
  /**
   * Baseline: die Erholungs-Normalwerte (Ruhepuls, HRV …), an denen Claude Tagesform
   * misst. Höchstens eine, sonst gäbe es zwei Maßstäbe.
   */
  baseline: {
    bezeichnung: 'Baseline',
    bedeutung: 'Erholungs-Normalwerte: Ruhepuls, HRV, Schlaf',
    gruppe: 'Baseline',
    reihenfolge: 40,
    felder: GRUNDFELDER,
    sperrbar: false,
    imVerfahren: 'voll',
    hoechstens: 1,
  },
  /**
   * Rennen: Ziel- oder Nebenrennen mit Datum, Distanz, Zielzeit und später Ergebnis. Das
   * Datum ist Pflicht: *Zu klären* braucht den Renntag, um ein gelaufenes Rennen ohne
   * Ergebnis zu erkennen, und gelaufene Rennen bilden die Rennhistorie. Distanz, Zielzeit
   * und Ergebnis sind Felder statt Text (Issue #112), damit die kompakte Zeile in der
   * Verfahrensantwort ohne den Text aussagekräftig ist und *Zu klären* das fehlende
   * Ergebnis am Feld erkennt. Die Distanz ist Pflicht, weil ein Rennen ohne sie nicht
   * einzuordnen ist; Bestandsfassungen von vor dem Feld haben keine, die nächste Fassung
   * braucht sie. Kein Block: Ein Block zielt auf ein Rennen (`zielrennen`), nicht umgekehrt.
   */
  rennen: {
    bezeichnung: 'Rennen',
    bedeutung: 'Ziel- oder Nebenrennen',
    gruppe: 'Rennen',
    reihenfolge: 50,
    felder: { ...GRUNDFELDER, datum: 'pflicht', distanz_km: 'pflicht', zielzeit: 'erlaubt', ergebnis: 'erlaubt' },
    sperrbar: false,
    imVerfahren: 'kompakt',
    zuKlaeren: 'rennen-gelaufen',
  },
  /**
   * Block: ein Zeitraum der Vorbereitung mit einem Zweck, als Kalenderwochen von–bis.
   * Beide sind Pflicht, weil die Geltung der Einträge für ihn sonst kein Ende hätte und
   * *Zu klären* nicht merkte, dass er vorbei ist. Optional ein Zielrennen. Er trägt
   * selbst keinen Block: Blöcke liegen nebeneinander, nicht ineinander (Glossar *Block*),
   * und überschneiden sich nicht (`block.ueberschneidung`).
   */
  block: {
    bezeichnung: 'Block',
    bedeutung: 'Zeitraum mit einem Zweck, Phase im Text',
    gruppe: 'Blöcke',
    reihenfolge: 55,
    felder: { ...GRUNDFELDER, von_kw: 'pflicht', bis_kw: 'pflicht', zielrennen: 'erlaubt' },
    sperrbar: false,
    imVerfahren: 'voll-solange-laufend',
    zuKlaeren: 'block-vorbei',
  },
  /**
   * Termin: ein befristeter Zeitraum, der den Plan betrifft (Urlaub, Reise, Camp), von
   * `datum` bis `bis`. Er steht nicht im Profil, weil er ein Ende hat: Ist er vorbei, fällt
   * er aus den Grundlagen, ohne dass Claude ihn erledigen muss — deshalb auch nichts unter
   * *Zu klären*. Ein eintägiger Termin lässt `bis` weg.
   */
  termin: {
    bezeichnung: 'Termin',
    bedeutung: 'Urlaub, Reise, Camp mit Datum; nicht ins Profil',
    gruppe: 'Termine',
    reihenfolge: 57,
    felder: { ...GRUNDFELDER, datum: 'pflicht', bis: 'erlaubt' },
    sperrbar: false,
    imVerfahren: 'kompakt',
    zeitraumInTagen: true,
  },
  /**
   * Beschwerde: eine aktive gesundheitliche Einschränkung (Wade, Rücken), die vor jeder
   * Planung zählt. Sie steht vor den Regeln, damit Claude sie zuerst liest. Geltung über
   * einen Block ist erlaubt, meist gilt sie, bis sie erledigt ist.
   */
  beschwerde: {
    bezeichnung: 'Beschwerde',
    bedeutung: 'aktive Verletzung oder Einschränkung',
    gruppe: 'Beschwerden',
    reihenfolge: 60,
    felder: { ...GRUNDFELDER, block: 'erlaubt' },
    sperrbar: false,
    imVerfahren: 'voll',
  },
  /**
   * Regel: eine persönliche Vorgabe, die Claude von selbst prüft. Sie steht **immer** in
   * den Grundlagen — eine Woche hätte sie nur, wenn sie kopiert würde, und genau so
   * entstanden in #71 vier Fassungen derselben Ampel. Gilt sie nur für einen Block,
   * trägt sie den Block. Sperrbar, weil eine widerlegte Regel ein Fehler ist, den Claude
   * nicht wiederholen soll.
   */
  regel: {
    bezeichnung: 'Regel',
    bedeutung: 'prüfst du ungefragt: Ampeln, Grenzen, Messkonventionen',
    gruppe: 'Regeln',
    reihenfolge: 70,
    felder: { ...GRUNDFELDER, block: 'erlaubt' },
    verbotenMit: { woche: 'regel.ohne-woche' },
    sperrbar: true,
    imVerfahren: 'voll',
  },
  /**
   * Beobachtung: eine Hypothese über den Athleten, die sich bestätigen oder widerlegen
   * lässt. Es gibt sie in den Grundlagen und in einer Woche (dann mit `woche`). Sperrbar:
   * Eine widerlegte Annahme ist der typische Fehler, den Claude sonst wiederholt.
   */
  beobachtung: {
    bezeichnung: 'Beobachtung',
    bedeutung: 'Hypothese, an Daten prüfbar, noch keine Regel',
    gruppe: 'Beobachtungen',
    reihenfolge: 80,
    felder: { ...GRUNDFELDER, woche: 'erlaubt', block: 'erlaubt' },
    sperrbar: true,
    imVerfahren: 'kompakt',
  },
  /**
   * Begriff: ein Trainingsbegriff, wie dieser Athlet ihn versteht (Schwelle, ST, LT1).
   * Geltung über einen Block ist erlaubt, wenn ein Block einen Begriff anders fasst.
   * Nicht sperrbar: Ein falsch verstandener Begriff wird korrigiert, nicht gesperrt.
   */
  begriff: {
    bezeichnung: 'Begriff',
    bedeutung: 'Trainingsbegriff, wie dieser Athlet ihn versteht',
    gruppe: 'Begriffe',
    reihenfolge: 90,
    felder: { ...GRUNDFELDER, block: 'erlaubt' },
    sperrbar: false,
    imVerfahren: 'kompakt',
  },
  /**
   * Offener Punkt: eine Frage oder Aufgabe, die bleibt, bis sie erledigt ist. In den
   * Grundlagen dauerhaft oder für einen Block, oder in der Woche, in der er entstand.
   * Dort bleibt er *aktiv*, bis er erledigt ist, und erscheint in jeder späteren Woche
   * mit seiner Herkunftswoche: Abgeschrieben in die nächste Woche würde er zur Kopie, die
   * auseinanderläuft (Glossar *Offener Punkt*).
   */
  offener_punkt: {
    bezeichnung: 'Offener Punkt',
    bedeutung: 'Frage oder Aufgabe, bis sie erledigt ist',
    gruppe: 'Offene Punkte',
    reihenfolge: 100,
    felder: { ...GRUNDFELDER, woche: 'erlaubt', block: 'erlaubt' },
    sperrbar: false,
    imVerfahren: 'kompakt',
    inSpaeterenWochen: true,
  },
  /**
   * Entscheidung: eine strategische Festlegung, die länger gilt als eine Woche. Was nur
   * für eine Woche gilt, ist eine Entscheidung der Woche (mit `woche`), keine Regel.
   */
  entscheidung: {
    bezeichnung: 'Entscheidung',
    bedeutung: 'strategische Festlegung; mit woche nur für sie',
    gruppe: 'Entscheidungen',
    reihenfolge: 110,
    felder: { ...GRUNDFELDER, woche: 'erlaubt', block: 'erlaubt' },
    sperrbar: false,
    imVerfahren: 'kompakt',
  },
  /**
   * Wochenkopf: Zweck und Leitplanken einer Woche, sein Status ist der Status der Woche
   * (Entwurf, läuft, abgeschlossen). Die Woche ist Pflicht, sie ist alles, was er
   * adressiert. Höchstens einer je Woche, auch neben einem erledigten: Zwei Köpfe ließen
   * offen, welcher Status gilt. Ist die Woche vorbei und er nicht erledigt, steht das
   * unter *Zu klären*. Nicht im Verfahren: Er gehört zur Woche, nicht zu den Grundlagen.
   */
  wochenkopf: {
    bezeichnung: 'Wochenkopf',
    bedeutung: 'Zweck und Leitplanken; sein Status ist der der Woche',
    gruppe: 'Wochenkopf',
    reihenfolge: 200,
    felder: { ...GRUNDFELDER, woche: 'pflicht' },
    sperrbar: false,
    imVerfahren: false,
    hoechstens: 1,
    zuKlaeren: 'woche-offen',
    inDerWoche: 'kopf',
    traegtWochenstatus: true,
  },
  /**
   * Rückblick: was die Woche gebracht hat, geschrieben zum Wochenabschluss. Woche
   * Pflicht, höchstens einer je Woche — ein zweiter Rückblick wäre eine neue Fassung des
   * ersten. Er steht unter dem Wochenkopf über den Tagen, damit er bei einer
   * abgeschlossenen Woche zuerst gelesen wird.
   */
  rueckblick: {
    bezeichnung: 'Rückblick',
    bedeutung: 'was die Woche gebracht hat',
    gruppe: 'Rückblick',
    reihenfolge: 205,
    felder: { ...GRUNDFELDER, woche: 'pflicht' },
    sperrbar: false,
    imVerfahren: false,
    hoechstens: 1,
    inDerWoche: 'kopf',
  },
  /**
   * Tag: das mit dem Athleten vereinbarte Soll eines Datums. Das Datum ist Pflicht, die
   * Woche leitet der Server daraus ab. Höchstens einer je Datum: Ein geändertes Soll ist
   * eine neue Fassung, und nur so zeigen die Fassungen, was vorher vereinbart war (Glossar
   * *Tag*). `schluessel` markiert einen Tag mit Schlüsseleinheit; erkannt wird sie nicht
   * vom Server.
   */
  tag: {
    bezeichnung: 'Tag',
    bedeutung: 'vereinbartes Soll, wo es vom Coach-Plan abweicht',
    gruppe: 'Tage',
    reihenfolge: 210,
    felder: { ...GRUNDFELDER, woche: 'erlaubt', datum: 'pflicht', schluessel: 'erlaubt' },
    sperrbar: false,
    imVerfahren: false,
    hoechstens: 1,
    hoechstensJe: 'datum',
    wocheAusDatum: true,
    inDerWoche: 'tag',
  },
  /**
   * Meldung: eine Aussage zu einem Zeitpunkt, meist vom Athleten, optional zu einer
   * Aktivität. Der Zeitpunkt ist Pflicht, die Woche ergibt sich daraus. Sie wird nicht
   * überarbeitet, denn gegen sie prüft Claude: Nach der ersten Fassung lässt sie sich nur
   * noch verwerfen (`meldung.nur-verwerfen`). Mit Aktivität steht sie unter ihr, sonst
   * unter dem Tag ihres Datums.
   */
  meldung: {
    bezeichnung: 'Meldung',
    bedeutung: 'Aussage des Athleten zu einem Zeitpunkt',
    gruppe: 'Meldungen',
    reihenfolge: 215,
    felder: { ...GRUNDFELDER, woche: 'erlaubt', datum: 'pflicht', aktivitaet_id: 'erlaubt' },
    sperrbar: false,
    imVerfahren: false,
    wocheAusDatum: true,
    datumMitUhrzeit: true,
    nachErsterFassungNur: 'verworfen',
    inDerWoche: 'unter-aktivitaet',
  },
  /**
   * Bewertung: Claudes Urteil über eine Aktivität — Soll gegen Ist, welche Zahl gilt,
   * Ampel-Ergebnis. Die Aktivität ist Pflicht, Datum und Woche setzt der Server aus ihr
   * (`datumAusAktivitaet`). Höchstens eine je Aktivität, auch neben einer erledigten:
   * Nach einem Einwand ändert sie sich als neue Fassung, und die frühere bleibt sichtbar
   * (Glossar *Bewertung*). Steht in der Woche nach den Meldungen derselben Aktivität,
   * weil sie gegen sie geprüft wird.
   */
  bewertung: {
    bezeichnung: 'Bewertung',
    bedeutung: 'dein Urteil über eine Aktivität: Soll gegen Ist',
    gruppe: 'Bewertungen',
    reihenfolge: 220,
    felder: { ...GRUNDFELDER, aktivitaet_id: 'pflicht' },
    sperrbar: false,
    imVerfahren: false,
    hoechstens: 1,
    hoechstensJe: 'aktivitaet',
    datumAusAktivitaet: true,
    bespricht: true,
    inDerWoche: 'unter-aktivitaet',
  },
  /**
   * Thema: alles außerhalb der Kern-Arten, mit einem Titel von Claude. Steht am Ende,
   * weil das Verfahren die Kern-Arten gezielt anspricht und Themen nur mitliest. Häufen
   * sich Themen mit ähnlichem Titel, fehlt eine Kern-Art (Glossar *Thema*).
   */
  thema: {
    bezeichnung: 'Thema',
    bedeutung: 'Dauerhaftes außerhalb der übrigen Arten',
    gruppe: 'Themen',
    reihenfolge: 900,
    felder: { ...GRUNDFELDER, block: 'erlaubt' },
    sperrbar: false,
    imVerfahren: 'kompakt',
  },
}

/** Gilt der Eintrag, wie die Grundlagen ihn zeigen: aktiv oder vorgeschlagen? */
export function geltend(e: Eintrag): boolean {
  return e.stand.status === 'aktiv' || e.stand.status === 'vorgeschlagen'
}

/** Ist das eine Art aus dem Enum? */
export function istArt(wert: unknown): wert is Art {
  return typeof wert === 'string' && (ARTEN as readonly string[]).includes(wert)
}

/** Die Beschreibung einer Art; seit #96 ist jede beschrieben. */
export function beschreibung(art: Art): ArtBeschreibung {
  return ARTEN_BESCHRIEBEN[art]
}

/** Gruppe und Position eines Eintrags im Lieferformat. */
export function lieferGruppe(art: Art): { gruppe: string, reihenfolge: number } {
  const { gruppe, reihenfolge } = ARTEN_BESCHRIEBEN[art]
  return { gruppe, reihenfolge }
}

/**
 * Die Bezeichnungen der Arten, auf die `trifft` zutrifft, als Aufzählung („Tag und
 * Meldung“) — für Texte an Claude, die eine Art nennen, ohne sie fest zu verdrahten.
 */
export function artenMit(trifft: (b: ArtBeschreibung) => boolean): string {
  const namen = Object.values(ARTEN_BESCHRIEBEN).filter(trifft).map(b => b.bezeichnung)
  return namen.length > 1 ? `${namen.slice(0, -1).join(', ')} und ${namen.at(-1)}` : namen.join('')
}

/** Trägt ein Eintrag dieser Art den Status seiner Woche? */
export function traegtWochenstatus(art: Art): boolean {
  return beschreibung(art).traegtWochenstatus ?? false
}

/**
 * Teilt eine nach der Registry sortierte Liste in ihre Gruppen, in der Reihenfolge der
 * Liste: aufeinanderfolgende Glieder derselben Gruppe kommen zusammen. Für Lieferformat,
 * Woche und Grundlagen im Browser.
 */
export function inGruppen<T>(sortiert: T[], art: (t: T) => Art): { gruppe: string, glieder: T[] }[] {
  const gruppen: { gruppe: string, glieder: T[] }[] = []
  for (const t of sortiert) {
    const { gruppe } = lieferGruppe(art(t))
    const letzte = gruppen.at(-1)
    if (letzte?.gruppe === gruppe) letzte.glieder.push(t)
    else gruppen.push({ gruppe, glieder: [t] })
  }
  return gruppen
}

/** Wie ein Eintrag dieser Art im Anhang der Verfahren steht; `false`, wenn gar nicht. */
export function verfahrensform(art: Art): Verfahrensform | false {
  return beschreibung(art).imVerfahren ?? false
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

/** Beim Umzug höchstens so viele Sperren, damit Platz für neue bleibt (`umzug.md`). */
export const SPERREN_IM_UMZUG = 7

/**
 * Setzt die Grenzen der Sperren in einen Verfahrenstext ein, wie `{BETREIBER}` den Namen:
 * `{HOECHSTENS_SPERREN}` und `{SPERREN_IM_UMZUG}`. So steht jede Zahl nur hier.
 */
export function mitSperrenGrenzen(text: string): string {
  return text
    .replaceAll('{HOECHSTENS_SPERREN}', String(HOECHSTENS_SPERREN))
    .replaceAll('{SPERREN_IM_UMZUG}', String(SPERREN_IM_UMZUG))
}

/** Worüber `hoechstens` zählt: das Feld, das die Einträge gruppiert, und der Satzteil dazu. */
const ZAEHLT_JE: Record<NonNullable<ArtBeschreibung['hoechstensJe']>, { feld: Feld, text: string }> = {
  woche: { feld: 'woche', text: ' je Woche' },
  datum: { feld: 'datum', text: ' je Datum' },
  aktivitaet: { feld: 'aktivitaet_id', text: ' je Aktivität' },
}

/** Das Feld, über das die Obergrenze einer Art zählt. Fehlt `hoechstensJe`: die Woche. */
function zaehltJe(b: ArtBeschreibung): Feld {
  return ZAEHLT_JE[b.hoechstensJe ?? 'woche'].feld
}

/**
 * Worüber die Obergrenze einer Art zählt, als Satzteil: „je Woche“, „je Datum“ … oder
 * nichts, wenn eine Art ohne Woche je Athlet zählt.
 */
function jeText(b: ArtBeschreibung): string {
  const je = ZAEHLT_JE[b.hoechstensJe ?? 'woche']
  return je.feld === 'woche' && !b.felder.woche ? '' : je.text
}

/**
 * Der Teil der Beschreibung des Schreib-Tools, der je Art sagt, was sie ist, und ihre
 * Felder nennt — nur die über `GRUNDFELDER` hinaus, denn die trägt jede Art, und die
 * Beschreibung kostet in jedem Gespräch Kontext (Issue #112).
 */
export function beschreibeArten(): string {
  const grund = Object.keys(GRUNDFELDER)
  const beschrieben = Object.entries(ARTEN_BESCHRIEBEN).map(([art, b]) => {
    const felder = Object.entries(felderVon(b))
      .filter(([feld]) => !grund.includes(feld))
      .map(([feld, regel]) => {
        if (feld === 'woche' && b.wocheAusDatum) return 'woche (aus dem Datum)'
        if (feld === 'datum' && b.datumMitUhrzeit) return `datum als YYYY-MM-DDTHH:MM${regel === 'pflicht' ? ' (Pflicht)' : ''}`
        return regel === 'pflicht' ? `${feld} (Pflicht)` : feld
      })
    const teile = [
      b.bedeutung,
      ...(b.hoechstens ? [`höchstens ${b.hoechstens}${jeText(b)}`] : []),
      ...(b.nachErsterFassungNur ? [`nach der ersten Fassung nur noch ${b.nachErsterFassungNur}`] : []),
      ...(felder.length > 0 ? [felder.join(', ')] : []),
      ...(b.datumAusAktivitaet ? ['datum und woche setzt der Server aus der Aktivität'] : []),
    ]
    return `\`${art}\`: ${teile.join('; ')}.`
  })
  return `Arten, je mit Feldern über ${grund.join(', ')} hinaus: ${beschrieben.join(' ')}`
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
  // Die Art ist fest (Glossar *Eintrag*): Wird aus einer Beobachtung eine Regel, entsteht
  // ein neuer Eintrag, und der alte wird erledigt. Sonst verlöre die Fassung ihre Bedeutung.
  'art.unveraenderlich': 'Die Art eines bestehenden Eintrags soll geändert werden.',
  // Regeln stehen immer in den Grundlagen (Glossar *Regel*). Eine Regel je Woche ist
  // genau die Kopie, aus der in #71 widersprüchliche Varianten entstanden.
  'regel.ohne-woche': 'Eine Regel mit Woche.',
  // Konfiguration, Profil, Form und Baseline gibt es je einmal (Glossar *Art*). Gezählt
  // wird jeder nicht verworfene Eintrag, auch ein erledigter: Ein neuer Stand ist eine
  // neue Fassung, sonst stünden zwei Formen nebeneinander und keiner wüsste, welche gilt.
  'art.obergrenze': 'Mehr nicht verworfene Einträge einer Art, als die Registry erlaubt.',
  // Ein Block, der nach seinem Ende beginnt, hätte keine Woche, in der er gilt.
  'block.von-nicht-nach-bis': 'Ein Block, dessen von_kw nach seiner bis_kw liegt.',
  // Blöcke überschneiden sich nicht (Glossar *Block*): Sonst gälten in einer Woche die
  // Einträge zweier Blöcke mit verschiedenem Zweck. Verworfene zählen nicht.
  'block.ueberschneidung': 'Zwei nicht verworfene Blöcke teilen sich eine Woche.',
  // Ein Termin, der nach seinem letzten Tag beginnt, berührte keinen Tag.
  'termin.datum-nicht-nach-bis': 'Ein Termin, dessen datum nach seinem bis liegt.',
  // Bei Tag und Meldung ergibt sich die Woche aus dem Datum (ISO 8601, `isoWoche`). Eine
  // abweichende Woche hieße, der Eintrag stünde in einer Woche, zu der sein Datum nicht
  // gehört, und fehlte in der richtigen.
  'woche.aus-datum': 'Eine Woche, die nicht zum Datum passt.',
  // Datum und Woche einer Bewertung kommen aus ihrer Aktivität (ADR-0013: das Ist steht
  // im Archiv, nicht im Trainingsbuch). Ohne Aktivität im Archiv gäbe es keine Woche, und
  // die Bewertung hinge an nichts.
  'aktivitaet.im-archiv': 'Eine Aktivität, die nicht im Archiv liegt, wo die Art sie dort braucht.',
  // Gegen eine Meldung prüft Claude später, was der Athlet gesagt hat (Glossar *Meldung*).
  // Überarbeitet wäre sie kein Beleg mehr; eine falsche wird verworfen, mit Warum.
  'meldung.nur-verwerfen': 'Eine Meldung soll nach der ersten Fassung anders als durch Verwerfen geändert werden.',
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
  // Höchstens `HOECHSTENS_SPERREN`: Nur ihr Titel geht ins Verfahren, und eine lange Liste wird nicht
  // mehr befolgt (#71). Claude schlägt dem Athleten dann vor, welche wegfällt.
  'sperre.hoechstens': `Mehr als ${HOECHSTENS_SPERREN} Sperren.`,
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
  /**
   * Bei Arten mit `datumAusAktivitaet`: das Datum der Aktivität im Archiv, `null`, wenn
   * sie dort nicht liegt. Fehlt, wenn nicht nachgesehen wurde.
   */
  aktivitaetDatum?: string | null
}

/**
 * Die Art eines Vorhabens: bei einem bestehenden Eintrag seine feste Art, bei einem neuen
 * die aus der Eingabe — ungeprüft, bis `pruefeAufruf` sie angenommen hat.
 */
export function artDes(v: Pick<Vorhaben, 'bisher' | 'eingabe'>): unknown {
  return v.bisher?.art ?? v.eingabe.art
}

/** Die Kalenderwoche für `woche`, `von_kw` und `bis_kw`: streng, dieselbe Prüfung wie überall (`istKalenderwoche`). */
const KALENDERWOCHE = {
  gilt: (w: unknown) => istKalenderwoche(w),
  satz: 'Die Kalenderwoche hat die Form YYYY-Www und muss es geben, z. B. 2026-W50.',
}

/**
 * Eine Laufzeit, `H:MM:SS` oder `M:SS` (Issue #112). Für Zielzeit und Ergebnis eines
 * Rennens: als Text, so wie der Athlet sie sagt, aber in einer Form, die sich vergleichen
 * lässt.
 */
const LAUFZEIT = {
  gilt: (w: unknown) => typeof w === 'string' && /^(?:\d{1,2}:[0-5]\d:[0-5]\d|[0-5]?\d:[0-5]\d)$/.test(w),
  satz: 'Eine Laufzeit hat die Form H:MM:SS oder M:SS, z. B. 1:24:30 oder 38:10.',
}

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
  woche: KALENDERWOCHE,
  // Ein Tag im Kalender, ISO. Den Zeitpunkt einer Meldung prüft `ZEITPUNKT`.
  datum: {
    gilt: istKalendertag,
    satz: 'Das Datum hat die Form YYYY-MM-DD und ist ein Tag im Kalender, z. B. 2027-04-04.',
  },
  bis: {
    gilt: istKalendertag,
    satz: 'Der letzte Tag hat die Form YYYY-MM-DD, z. B. 2027-01-02.',
  },
  aktivitaet_id: {
    gilt: w => Number.isInteger(w) && (w as number) > 0,
    satz: 'Die Aktivitäts-Id ist eine ganze Zahl, wie get_week und get_activities sie zeigen.',
  },
  von_kw: KALENDERWOCHE,
  bis_kw: KALENDERWOCHE,
  distanz_km: {
    gilt: w => typeof w === 'number' && Number.isFinite(w) && w > 0,
    satz: 'Die Distanz ist eine Zahl in km mit Punkt, z. B. 21.1.',
  },
  zielzeit: LAUFZEIT,
  ergebnis: LAUFZEIT,
  aufgeraeumt: {
    gilt: istKalendertag,
    satz: 'Der Tag des Aufräumens hat die Form YYYY-MM-DD und ist ein Tag im Kalender, z. B. 2026-12-20.',
  },
}

/**
 * Das Datum einer Art mit `datumMitUhrzeit`: ein Zeitpunkt in Ortszeit, wie der Athlet
 * ihn erlebt, oder nur der Tag, wenn die Uhrzeit nicht bekannt ist.
 */
const ZEITPUNKT = {
  gilt: (w: unknown) => {
    if (typeof w !== 'string') return false
    const m = /^(\d{4}-\d{2}-\d{2})(?:T([01]\d|2[0-3]):[0-5]\d)?$/.exec(w)
    return m !== null && istKalendertag(m[1])
  },
  satz: 'Der Zeitpunkt hat die Form YYYY-MM-DDTHH:MM (Ortszeit), z. B. 2026-12-08T19:30; ist die Uhrzeit unbekannt, reicht YYYY-MM-DD.',
}

/**
 * Die Woche, die sich bei einer Art mit `wocheAusDatum` aus dem Datum ergibt, oder
 * `null`, wenn die Art sie nicht ableitet oder das Datum nicht in Form ist. Die Rechnung
 * selbst steht nur in `isoWoche`.
 */
export function wocheAusDatum(art: Art, datum: unknown): string | null {
  const b = beschreibung(art)
  if (!b.wocheAusDatum) return null
  const format = b.datumMitUhrzeit ? ZEITPUNKT : FORMATE.datum!
  if (!format.gilt(datum)) return null
  return isoWoche(String(datum).slice(0, 10))
}

/** `YYYY-MM-DD` und ein Tag, den es gibt (kein 30. Februar). */
function istKalendertag(wert: unknown): boolean {
  if (typeof wert !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(wert)) return false
  const d = new Date(`${wert}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === wert
}

/** Ist ein Wert gesetzt (weder fehlend noch `null` noch leerer Text)? */
export function gesetzt(wert: unknown): boolean {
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
export function pruefeAufruf(vorhaben: Vorhaben[], bestand: Eintrag[]): Verstoss[] {
  const verstoesse: Verstoss[] = []
  const nachId = new Map(bestand.map(e => [e.id, e]))
  const melde = (v: Vorhaben, feld: string, pruefung: PruefName, satz: string) => {
    const id = typeof v.eingabe.id === 'string' ? v.eingabe.id : undefined
    verstoesse.push({ position: v.position, ...(id ? { id } : {}), feld, pruefung, satz })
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
    const art = artDes(v)
    if (!gesetzt(art)) {
      melde(v, 'art', 'feld.pflicht', 'Ein neuer Eintrag braucht `art`.')
      continue
    }
    if (!istArt(art)) {
      melde(v, 'art', 'art.unbekannt', `Die Art „${String(art)}“ gibt es nicht. Erlaubt sind: ${ARTEN.join(', ')}; für alles außerhalb des Kerns \`thema\`.`)
      continue
    }
    const b = ARTEN_BESCHRIEBEN[art]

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
          melde(v, feld, 'feld.nicht-erlaubt', `Ein Eintrag der Art ${art} (${b.bezeichnung}) trägt kein \`${feld}\`. Seine Felder: ${Object.keys(felder).join(', ')}.`)
        }
        continue
      }
      if (regel === 'pflicht' && !gesetzt(wert)) {
        melde(v, feld, 'feld.pflicht', `\`${feld}\` ist bei der Art ${art} (${b.bezeichnung}) Pflicht und darf nicht leer sein.`)
        continue
      }
      const format = feld === 'datum' && b.datumMitUhrzeit ? ZEITPUNKT : FORMATE[feld]
      if (format && gesetzt(wert) && !format.gilt(wert)) {
        melde(v, feld, 'feld.format', `„${String(wert)}“ passt nicht. ${format.satz}`)
      }
    }

    const abgeleitet = wocheAusDatum(art, v.nachher.datum)
    if (abgeleitet && KALENDERWOCHE.gilt(v.nachher.woche) && v.nachher.woche !== abgeleitet) {
      melde(v, 'woche', 'woche.aus-datum', `Das Datum ${String(v.nachher.datum)} liegt in der Woche ${abgeleitet}, nicht in ${String(v.nachher.woche)}. `
        + 'Bei dieser Art ergibt sich die Woche aus dem Datum: Lass `woche` weg oder korrigiere das Datum.')
    }

    if (b.datumAusAktivitaet && Number.isInteger(v.nachher.aktivitaet_id) && v.aktivitaetDatum === null) {
      melde(v, 'aktivitaet_id', 'aktivitaet.im-archiv', `Die Aktivität ${String(v.nachher.aktivitaet_id)} liegt nicht im Archiv. `
        + 'Lies die Woche mit get_week oder den Tag mit get_activities: Das holt neue Aktivitäten von Garmin und zeigt ihre Ids. Dann schreib die Bewertung noch einmal.')
    }

    if (v.bisher && b.nachErsterFassungNur) {
      const nur = b.nachErsterFassungNur
      if (v.nachher.status !== nur) {
        melde(v, 'status', 'meldung.nur-verwerfen', `Eine ${b.bezeichnung} wird nach der ersten Fassung nicht mehr geändert, nur noch verworfen. `
          + `Setze \`status: ${nur}\` mit warum; was neu gesagt wurde, ist eine neue ${b.bezeichnung}.`)
      }
      for (const feld of FELDER) {
        if (feld === 'status' || v.nachher[feld] === v.bisher.stand[feld]) continue
        melde(v, feld, 'meldung.nur-verwerfen', `Eine ${b.bezeichnung} wird nicht überarbeitet: \`${feld}\` bleibt, wie es war. `
          + `Schick nur \`status: ${nur}\` und warum; was neu gesagt wurde, ist eine neue ${b.bezeichnung}.`)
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

    const { von_kw: von, bis_kw: bis } = v.nachher
    if (felder.von_kw && felder.bis_kw && KALENDERWOCHE.gilt(von) && KALENDERWOCHE.gilt(bis) && String(von) > String(bis)) {
      melde(v, 'bis_kw', 'block.von-nicht-nach-bis', `Der Block beginnt ${String(von)} und endet ${String(bis)}, also vor seinem Beginn. \`von_kw\` ist die erste, \`bis_kw\` die letzte Woche; ein Block aus einer Woche hat beide gleich.`)
    }

    const { datum, bis: letzter } = v.nachher
    if (b.zeitraumInTagen && istKalendertag(datum) && istKalendertag(letzter) && String(datum) > String(letzter)) {
      melde(v, 'bis', 'termin.datum-nicht-nach-bis', `Der Termin beginnt ${String(datum)} und endet ${String(letzter)}, also vor seinem Beginn. \`bis\` ist der letzte Tag; ein eintägiger Termin lässt \`bis\` weg.`)
    }

    if (eingabe.sperre === true && v.nachher.status !== 'verworfen') {
      melde(v, 'sperre', 'sperre.nur-verworfen', 'Gesperrt wird nur ein verworfener Eintrag. Setze zugleich `status: verworfen` oder lass die Sperre weg.')
    }
  }

  // Die Prüfungen über den ganzen Bestand sehen nur Einträge, die für sich in Ordnung
  // sind: Ein fehlerhafter würde ohnehin nicht gespeichert, und sein Endzustand ist offen.
  const fehlerhaft = new Set(verstoesse.map(v => v.position))
  verstoesse.push(...pruefeGesamtbestand(vorhaben.filter(v => !fehlerhaft.has(v.position)), bestand))
  return verstoesse
}

/**
 * Die Prüfungen über den ganzen Bestand nach dem Aufruf: Duplikate, Obergrenzen je Art,
 * Überschneidung von Blöcken und die Zahl der Sperren. `vorhaben` sind nur die für sich
 * fehlerfreien Einträge des Aufrufs; die übrigen bestehenden Einträge gehen mit ihrem
 * bisherigen Stand ein.
 */
function pruefeGesamtbestand(vorhaben: Vorhaben[], bestand: Eintrag[]): Verstoss[] {
  const verstoesse: Verstoss[] = []

  // Der Endzustand: bestehende Einträge, überlagert mit diesem Aufruf, dazu die neuen.
  type Endstand = Pick<Record<Feld, unknown>, 'titel' | 'woche' | 'datum' | 'aktivitaet_id' | 'status' | 'sperre' | 'von_kw' | 'bis_kw'> & { art: Art, wer: string, v?: Vorhaben }
  const endstand = (art: Art, s: Partial<Record<Feld, unknown>>, wer: string, v?: Vorhaben): Endstand =>
    ({ art, titel: s.titel, woche: s.woche, datum: s.datum, aktivitaet_id: s.aktivitaet_id, status: s.status, sperre: s.sperre, von_kw: s.von_kw, bis_kw: s.bis_kw, wer, v })
  const geaendert = new Map(vorhaben.filter(v => v.bisher).map(v => [v.bisher!.id, v]))
  const ende: Endstand[] = bestand.map((e) => {
    const v = geaendert.get(e.id)
    return endstand(e.art, v ? v.nachher : e.stand, e.id, v)
  })
  for (const v of vorhaben.filter(v => !v.bisher)) {
    // Hier sind nur Vorhaben, die ihre Prüfung ohne Verstoß bestanden haben: die Art ist eine.
    ende.push(endstand(v.eingabe.art as Art, v.nachher, `Eintrag ${v.position} dieser Liste`, v))
  }
  const gilt = ende.filter(e => e.status !== 'verworfen')
  /** Die Kennung eines Eintrags im Verstoß: Position, dazu die ID bei einem bestehenden. */
  const an = (v: Vorhaben) => ({ position: v.position, ...(v.bisher ? { id: v.bisher.id } : {}) })

  // eintrag.duplikat: gleiche Art, gleicher Titel, gleiche Woche (beide leer zählt als
  // gleich), beide nicht verworfen. Gemeldet wird nur am neuen Eintrag. Bei Arten, deren
  // Woche aus dem Datum kommt, gehört das Datum dazu: Zwei Tage „Locker 8 km“ in einer
  // Woche sind zwei Tage, keine Wiederholung. Ebenso die Aktivität bei der Bewertung.
  const schluessel = (e: Endstand) => JSON.stringify([
    e.art, String(e.titel).trim(), e.woche ?? null,
    ...(beschreibung(e.art).wocheAusDatum || beschreibung(e.art).zeitraumInTagen ? [e.datum ?? null] : []),
    ...(beschreibung(e.art).datumAusAktivitaet ? [e.aktivitaet_id ?? null] : []),
  ])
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

  // art.obergrenze: je Art und Woche (ohne Woche: je Athlet) oder je Art und Datum
  // höchstens so viele nicht verworfene, wie die Registry sagt. Gemeldet an jedem Eintrag
  // dieses Aufrufs, der neu dazukommt: angelegt, aus *verworfen* zurückgeholt oder in die
  // Woche bzw. auf das Datum verschoben.
  const zaehlGruppe = (art: Art, s: Partial<Record<Feld, unknown>>) => {
    return JSON.stringify([art, s[zaehltJe(beschreibung(art))] ?? null])
  }
  const jeArtUndOrt = new Map<string, Endstand[]>()
  for (const e of gilt) {
    if (!beschreibung(e.art).hoechstens) continue
    const k = zaehlGruppe(e.art, e)
    jeArtUndOrt.set(k, [...(jeArtUndOrt.get(k) ?? []), e])
  }
  for (const gruppe of jeArtUndOrt.values()) {
    const b = beschreibung(gruppe[0]!.art)
    if (gruppe.length <= b.hoechstens!) continue
    for (const e of gruppe) {
      const v = e.v
      if (!v || (v.bisher && v.bisher.stand.status !== 'verworfen' && zaehlGruppe(e.art, v.bisher.stand) === zaehlGruppe(e.art, v.nachher))) continue
      const andere = gruppe.filter(x => x !== e).map(x => x.wer).join(', ')
      verstoesse.push({
        ...an(v),
        feld: 'art',
        pruefung: 'art.obergrenze',
        satz: `Einträge der Art ${e.art} (${b.bezeichnung}) gibt es höchstens ${b.hoechstens}${jeText(b)}, `
          + `gezählt wird alles, was nicht verworfen ist, auch Erledigtes. Es gibt schon: ${andere}. `
          + 'Ein neuer Stand ist eine neue Fassung: Ändere den bestehenden Eintrag über seine ID, mit warum.',
      })
    }
  }

  // block.ueberschneidung: Zwei nicht verworfene Blöcke dürfen keine Woche teilen. Die
  // Wochen sind `YYYY-Www` und damit als Text sortierbar. Gemeldet an den Blöcken dieses
  // Aufrufs; ein Block mit fehlerhaften Wochen ist schon vorher aussortiert.
  const bloecke = gilt.filter(e => e.art === 'block' && typeof e.von_kw === 'string' && typeof e.bis_kw === 'string')
  for (const e of bloecke) {
    if (!e.v) continue
    const andere = bloecke.filter(x => x !== e && String(x.von_kw) <= String(e.bis_kw) && String(e.von_kw) <= String(x.bis_kw))
    if (andere.length === 0) continue
    verstoesse.push({
      ...an(e.v),
      feld: 'von_kw',
      pruefung: 'block.ueberschneidung',
      satz: `Der Block ${String(e.von_kw)}–${String(e.bis_kw)} überschneidet sich mit `
        + andere.map(x => `${x.wer} (${String(x.von_kw)}–${String(x.bis_kw)})`).join(', ')
        + '. Blöcke liegen nebeneinander: Verschiebe die Wochen, verkürze den anderen Block (mit warum) oder verwirf ihn.',
    })
  }

  // sperre.hoechstens: gezählt über den Endzustand, gemeldet an jedem Eintrag, der
  // in diesem Aufruf neu gesperrt wird.
  const sperren = ende.filter(e => e.sperre === true).length
  if (sperren > HOECHSTENS_SPERREN) {
    for (const v of vorhaben) {
      if (v.nachher.sperre === true && v.bisher?.stand.sperre !== true) {
        verstoesse.push({
          ...an(v),
          feld: 'sperre',
          pruefung: 'sperre.hoechstens',
          satz: `Höchstens ${HOECHSTENS_SPERREN} Sperren; nach diesem Aufruf wären es ${sperren}. Schlag dem Athleten vor, welche Sperre wegfällt (\`sperre: false\`), und schick dann beides zusammen.`,
        })
      }
    }
  }

  return verstoesse
}
