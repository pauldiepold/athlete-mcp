/**
 * Die **Erstbefüllung**: ein Jahr Körperdaten und Aktivitäten, nachdem ein Athlet
 * seinen Personal API Key hinterlegt hat (Issue #48, seit Issue #78 über eine Queue).
 *
 * Warum es sie gibt: Ein frisch verbundenes Konto hat noch gar kein Archiv. Bis zum
 * nächsten Cron-Lauf um 5 Uhr morgens sähe das Dashboard genauso aus wie eine kaputte
 * Verbindung — leer —, und der Cron holt ohnehin nur die letzten 14 Tage. Ein Jahr
 * ist, was Claude für eine Saison-Einordnung braucht (ADR-0004); Älteres holt der
 * Read-Through bei Bedarf.
 *
 * Abgrenzung, weil es drei ähnliche Läufe gibt:
 * - **Erstbefüllung** (hier) — einmalig ein Jahr, nach dem Verbinden, wiederholbar.
 * - **Nachlauffenster** (`koerperdatenNachlauf`) — die 14 Tage, die der nächtliche
 *   Cron bei jedem Lauf prüft, damit die laufende Historie lückenlos bleibt.
 * - **Backfill** (`scripts/backfill-koerperdaten.ts`) — der bewusste, unbegrenzte Lauf
 *   von Hand.
 *
 * **Warum eine Queue.** Ein Jahr Aktivitäten samt FIT sind bei einem fleißigen Läufer
 * mehrere hundert Downloads. `waitUntil` lebt nach der Antwort rund 30 Sekunden, ein
 * Queue-Consumer bis zu 15 Minuten je Nachricht, mit Wiederholung und Pause. Der Lauf
 * wird deshalb in **Monate** zerlegt, eine Nachricht je Monat, die neuesten zuerst
 * eingereiht — der Athlet sieht seine jüngsten Wochen zuerst. Der Consumer läuft
 * sequentiell (`max_concurrency` 1, `max_batch_size` 1): Garmin veröffentlicht keine
 * Rate-Limits.
 *
 * **Idempotent über das Archiv.** Welche Tage ein Monat noch braucht, steht in D1: ein
 * Körperdaten-Tag ohne Zeile, ein Aktivitäts-Tag ohne Markierung (*abgefragter Tag*).
 * Eine archivierte Aktivität wird nie noch einmal heruntergeladen. Eine doppelt
 * zugestellte Nachricht, ein zweimal gedrückter Knopf oder ein Lauf, der nach einem
 * Abbruch neu angestoßen wird, holt deshalb nur, was fehlt.
 *
 * **Beobachtbar über den KV**, in zwei Arten von Einträgen, damit keine zwei
 * aufeinanderfolgenden Nachrichten denselben Schlüssel schreiben (KV nimmt einen
 * Schreibvorgang pro Sekunde und Schlüssel an):
 * - `user:<id>:garmin:erstbefuellung` — der **Auftrag**: wann er begann und welche
 *   Monate dazugehören. Einmal geschrieben, beim Anstoßen.
 * - `user:<id>:garmin:erstbefuellung:<YYYY-MM>` — der **Stand eines Monats**: wartet,
 *   fertig oder gescheitert, mit Zählern. Geschrieben nur von den Nachrichten dieses
 *   Monats.
 * Gelesen wird beides in einem Bulk-Get, und daraus entsteht der Fortschritt, den
 * Startseite und Knopf zeigen (`erstbefuellungsStand`).
 */

import { meldeFehler } from "../verbindungen.js";
import { AktivitaetArchive } from "./aktivitaetArchive.js";
import { importiereAktivitaeten } from "./aktivitaetImport.js";
import type { AktivitaetStore, ImportBilanz } from "./aktivitaetImport.js";
import type { Koerperdaten } from "./formatKoerperdaten.js";
import type { GarminClient } from "./garminClient.js";
import { GarminKeyFehlt, GarminKeyUngueltig } from "./garminZugang.js";
import { KoerperdatenArchive } from "./koerperdatenArchive.js";
import { holeKoerperdatenTage } from "./koerperdatenHolLauf.js";
import { buildGarminClient, fetchKoerperdatenLive, garminFehlerMeldung } from "./koerperdatenLive.js";
import { addDays, fensterStart } from "./koerperdatenNachlauf.js";
import type { KoerperdatenStore } from "./koerperdatenReadThrough.js";

/** Wie weit die Erstbefüllung zurückgeht: ein Jahr, heute eingeschlossen (ADR-0004). */
export const ERSTBEFUELLUNG_FENSTER_TAGE = 365;

/** Der Anfang des Fensters, das die Erstbefüllung betrachtet. */
export function erstbefuellungStart(heute: string): string {
  return addDays(heute, -(ERSTBEFUELLUNG_FENSTER_TAGE - 1));
}

/** Ein Monat des Fensters — das, was eine Nachricht holt. */
export interface ErstbefuellungMonat {
  /** `YYYY-MM`, der Schlüssel seines Stands. */
  monat: string;
  /** Erster Tag im Fenster, YYYY-MM-DD. */
  start: string;
  /** Letzter Tag im Fenster, YYYY-MM-DD. */
  end: string;
}

/** Der letzte Tag des Monats, in dem `tag` liegt. */
function monatsEnde(tag: string): string {
  const [jahr, monat] = tag.split("-").map(Number) as [number, number];
  // Tag 0 des Folgemonats ist der letzte dieses Monats.
  return new Date(Date.UTC(jahr, monat, 0)).toISOString().slice(0, 10);
}

/**
 * Das Fenster in Kalendermonate geschnitten, **die neuesten zuerst** — in dieser
 * Reihenfolge werden sie eingereiht. Der laufende Monat endet heute, der älteste
 * beginnt am Fensteranfang; meist sind es zwölf oder dreizehn.
 *
 * Kalendermonate statt 31-Tage-Scheiben, weil der Athlet in Monaten denkt
 * („Oktober fehlt noch") und weil ein Monat immer in ein *Stück* passt — vier Abrufe
 * für die Körperdaten, wie viele Tage davon auch fehlen.
 */
export function erstbefuellungsMonate(heute: string): ErstbefuellungMonat[] {
  const fensterStart = erstbefuellungStart(heute);
  const monate: ErstbefuellungMonat[] = [];
  for (let start = fensterStart; start <= heute; ) {
    const ende = monatsEnde(start);
    const end = ende < heute ? ende : heute;
    monate.push({ monat: start.slice(0, 7), start, end });
    start = addDays(end, 1);
  }
  return monate.reverse();
}

/**
 * Wie lange ein Lauf ohne jede Bewegung noch als *laufend* gilt — und damit den Knopf
 * sperrt. Bewegung ist der Beginn und jeder geschriebene Monats-Stand (auch ein
 * „wartet" vor einer Wiederholung).
 *
 * Großzügig, weil der Consumer **alle** Athleten nacheinander abarbeitet: Wer hinter
 * anderen eingereiht ist, sieht womöglich zwei Stunden lang keinen Fortschritt, ohne
 * dass etwas kaputt ist. Ohne Ablauf bliebe ein verlorener Lauf (Nachrichten nach
 * allen Wiederholungen verworfen, Queue geleert) dagegen für immer „am Laufen", und
 * der Knopf wäre tot.
 */
export const ERSTBEFUELLUNG_STILLSTAND_MS = 6 * 60 * 60 * 1000;

/**
 * Wie lange Auftrag und Monats-Stände im KV bleiben. Danach ist der Lauf vergessen,
 * und was fehlt, sagen allein die offenen Tage — ein Lauf von vor drei Monaten erklärt
 * nichts mehr. Ohne Ablauf sammelten sich die Monats-Einträge Jahr um Jahr an.
 */
export const ERSTBEFUELLUNG_AUFBEWAHRUNG_SEKUNDEN = 90 * 24 * 60 * 60;

/** Der KV-Eintrag des Auftrags. */
export function erstbefuellungKey(userId: string): string {
  return `user:${userId}:garmin:erstbefuellung`;
}

/** Der KV-Eintrag für den Stand eines Monats. */
export function monatsKey(userId: string, monat: string): string {
  return `${erstbefuellungKey(userId)}:${monat}`;
}

/**
 * Der Auftrag: wann er begann (zugleich seine Kennung) und welche Monate dazugehören —
 * nur die, in denen beim Anstoßen etwas fehlte, die neuesten zuerst.
 */
export interface ErstbefuellungAuftrag {
  begonnen: string;
  monate: string[];
}

/**
 * `wartet` — angefangen, aber noch nicht durch (Wiederholung nach einem Fehler oder
 * Fortsetzung, weil der Monat mehr Aktivitäten hat, als eine Nachricht lädt).
 * `fertig` — alles da, was Garmin für den Monat hatte. `gescheitert` — nach allen
 * Versuchen fehlt noch etwas, oder es gab keinen gültigen Key.
 */
export type MonatsStatus = "wartet" | "fertig" | "gescheitert";

/** Der Stand eines Monats, wie ihn seine Nachrichten hinterlassen. */
export interface MonatsStand {
  /** Der `begonnen` des Auftrags, zu dem er gehört — ein älterer Stand zählt nicht. */
  lauf: string;
  status: MonatsStatus;
  /** Der wievielte Versuch dieser Stand ist. */
  versuche: number;
  /** ISO-Zeitstempel des Schreibens. */
  aktualisiert: string;
  /** Körperdaten-Tage, die dieser Monat ins Archiv geschrieben hat. */
  geschrieben: number;
  /** Aktivitäten, die dieser Monat ins Archiv geholt hat. */
  importiert: number;
}

/**
 * `laeuft` — es fehlen noch Monate, und es bewegt sich etwas; ein zweiter Anstoß
 * startet nichts. `fertig` — jeder Monat ist abgeschlossen (gescheiterte darunter
 * stehen in `monateGescheitert`). `gescheitert` — kein einziger Monat kam durch.
 * `abgebrochen` — es fehlen Monate, aber seit `ERSTBEFUELLUNG_STILLSTAND_MS` bewegt
 * sich nichts mehr; der Knopf ist wieder frei.
 */
export type ErstbefuellungStatus = "laeuft" | "fertig" | "gescheitert" | "abgebrochen";

/**
 * Der beobachtbare Zustand der Erstbefüllung — das, was die Oberfläche liest. Bewusst
 * nur Zahlen und Zeitstempel: rohe Fehlermeldungen gehören ins Log, die Ansage an den
 * Athleten steht im Fehler-Marker.
 */
export interface ErstbefuellungLauf {
  status: ErstbefuellungStatus;
  /** ISO-Zeitstempel des Anstoßens. */
  begonnen: string;
  /** ISO-Zeitstempel der letzten Bewegung. */
  aktualisiert: string;
  /** Wie viele Monate der Auftrag umfasst. */
  monate: number;
  monateFertig: number;
  monateGescheitert: number;
  /** Körperdaten-Tage, die der Lauf bisher geschrieben hat. */
  geschrieben: number;
  /** Aktivitäten, die der Lauf bisher geholt hat. */
  importiert: number;
}

/**
 * Aus Auftrag und Monats-Ständen der Fortschritt — rein, damit die Regeln prüfbar
 * sind: Was als laufend gilt, sperrt den Knopf, und ein falsches „läuft" wäre ein
 * toter Knopf.
 */
export function erstbefuellungsStand(
  auftrag: ErstbefuellungAuftrag,
  staende: Map<string, MonatsStand | null>,
  jetzt: Date,
): ErstbefuellungLauf {
  let monateFertig = 0;
  let monateGescheitert = 0;
  let geschrieben = 0;
  let importiert = 0;
  let aktualisiert = auftrag.begonnen;

  for (const monat of auftrag.monate) {
    const stand = staende.get(monat);
    // Ein Stand aus einem früheren Auftrag sagt über diesen nichts.
    if (!stand || stand.lauf !== auftrag.begonnen) continue;
    if (stand.status === "fertig") monateFertig++;
    if (stand.status === "gescheitert") monateGescheitert++;
    geschrieben += stand.geschrieben;
    importiert += stand.importiert;
    if (stand.aktualisiert > aktualisiert) aktualisiert = stand.aktualisiert;
  }

  const monate = auftrag.monate.length;
  let status: ErstbefuellungStatus;
  if (monateFertig + monateGescheitert < monate) {
    const still = jetzt.getTime() - Date.parse(aktualisiert);
    status = still > ERSTBEFUELLUNG_STILLSTAND_MS ? "abgebrochen" : "laeuft";
  } else {
    status = monateFertig === 0 && monate > 0 ? "gescheitert" : "fertig";
  }

  return {
    status,
    begonnen: auftrag.begonnen,
    aktualisiert,
    monate,
    monateFertig,
    monateGescheitert,
    geschrieben,
    importiert,
  };
}

function parse<T>(roh: string | null | undefined): T | null {
  if (!roh) return null;
  try {
    return JSON.parse(roh) as T;
  } catch {
    return null;
  }
}

/** Der Auftrag, wenn einer da und lesbar ist. Der Zustand von vor der Queue (ohne `monate`) gilt als keiner. */
async function leseAuftrag(kv: KVNamespace, userId: string): Promise<ErstbefuellungAuftrag | null> {
  const auftrag = parse<ErstbefuellungAuftrag>(await kv.get(erstbefuellungKey(userId)));
  return auftrag && Array.isArray(auftrag.monate) && typeof auftrag.begonnen === "string"
    ? auftrag
    : null;
}

/**
 * Der Zustand der Erstbefüllung; `null`, wenn es noch keinen Auftrag gab.
 *
 * Die Monate kommen in **einem** Bulk-Get — die Startseite fragt während eines Laufs
 * alle zehn Sekunden, und dreizehn Einzel-Lesevorgänge je Abfrage wären Verschwendung.
 *
 * Ein Eintrag aus der Zeit vor der Queue (`laeuft`/`fertig`/`gescheitert` über 30
 * Tage) gilt als **keiner**: Er sagt über das Jahr nichts, und die offenen Tage daneben
 * zeigen ohnehin, was fehlt.
 */
export async function leseErstbefuellung(
  kv: KVNamespace,
  userId: string,
  jetzt: Date = new Date(),
): Promise<ErstbefuellungLauf | null> {
  const auftrag = await leseAuftrag(kv, userId);
  if (!auftrag) return null;
  return erstbefuellungsStand(auftrag, await leseMonatsStaende(kv, userId, auftrag.monate), jetzt);
}

async function leseMonatsStaende(
  kv: KVNamespace,
  userId: string,
  monate: string[],
): Promise<Map<string, MonatsStand | null>> {
  if (monate.length === 0) return new Map();
  const roh = await kv.get(monate.map((m) => monatsKey(userId, m)), "text");
  return new Map(monate.map((m) => [m, parse<MonatsStand>(roh.get(monatsKey(userId, m)))]));
}

/**
 * Die beiden Archive, so weit die Erstbefüllung sie braucht. `KoerperdatenArchive` und
 * `AktivitaetArchive` erfüllen das.
 */
export interface ErstbefuellungArchive {
  koerperdaten: Pick<KoerperdatenStore, "upsert"> & {
    vorhandeneTage(userId: string, start: string, end: string): Promise<Set<string>>;
  };
  aktivitaeten: AktivitaetStore;
}

/**
 * Die echten Archive über den Bindings einer Umgebung — für Consumer und Web-Adapter
 * dieselbe Stelle. Konkret getypt, damit die Startseite daneben `firstDate` lesen kann.
 */
export function erstbefuellungsArchive(db: D1Database, bucket: R2Bucket) {
  return {
    koerperdaten: new KoerperdatenArchive(db),
    aktivitaeten: new AktivitaetArchive(db, bucket),
  } satisfies ErstbefuellungArchive;
}

/** Was in einem Zeitraum fehlt, je Datentyp. */
export interface FehlendeTage {
  /** Tage ohne Körperdaten-Zeile. */
  koerperdaten: string[];
  /** Tage, deren Aktivitäten noch nie vollständig abgefragt wurden. */
  aktivitaeten: string[];
}

/**
 * Was in [start, end] fehlt — die eine Regel, an der Anstoßen, Consumer und Startseite
 * hängen: **ohne Archivzeile bzw. Markierung wird geholt, mit nicht.** Anders als der
 * Nachlauf frischt die Erstbefüllung nichts auf; sie füllt den Bereich, den ein Konto
 * noch nicht hat. Dass Vorhandenes nie noch einmal abgerufen wird, macht sie
 * wiederholbar: Ein zweiter Lauf nach einem Abbruch holt nur den Rest.
 */
export async function fehlendeTage(
  archive: ErstbefuellungArchive,
  userId: string,
  start: string,
  end: string,
): Promise<FehlendeTage> {
  const koerperdaten = await archive.koerperdaten.vorhandeneTage(userId, start, end);
  const aktivitaeten = await archive.aktivitaeten.abgefragteTage(userId, start, end);
  const offen: FehlendeTage = { koerperdaten: [], aktivitaeten: [] };
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (!koerperdaten.has(d)) offen.koerperdaten.push(d);
    if (!aktivitaeten.has(d)) offen.aktivitaeten.push(d);
  }
  return offen;
}

/** Jeder Tag, dem einer der beiden Datentypen fehlt — aufsteigend. */
function vereinigt(offen: FehlendeTage): string[] {
  return [...new Set([...offen.koerperdaten, ...offen.aktivitaeten])].sort();
}

/**
 * Die offenen Tage des ganzen Jahres, beide Datentypen zusammen — was ein Klick zu tun
 * hätte. Für die Startseite (Issue #67) und das Anstoßen: Ein Athlet, dessen
 * Körperdaten der Cron längst gefüllt hat, dem aber die Aktivitäten fehlen (die
 * Bestandsathleten nach dem Umstieg), hat genauso Grund für einen Lauf.
 */
export async function offeneErstbefuellungsTage(
  archive: ErstbefuellungArchive,
  userId: string,
  heute: string,
): Promise<string[]> {
  return vereinigt(await fehlendeTage(archive, userId, erstbefuellungStart(heute), heute));
}

/**
 * Die **verschleppten** Tage: die offenen Tage des Erstbefüllungs-Fensters, die
 * **außerhalb** des Nachlauffensters liegen — an die kommt der nächtliche Cron nicht
 * mehr heran.
 *
 * Der Unterschied ist der zwischen „wird morgen früh von selbst voll" und „bleibt für
 * immer leer, wenn niemand drückt" (Issue #67). Ein fehlender Tag von gestern ist der
 * Normalfall: Der Cron prüft die letzten 14 Tage bei jedem Lauf, und eine Fläche, die
 * ihn meldet, meldet an den meisten Morgen etwas. Was älter ist, erreicht nur noch der
 * Knopf des Athleten (oder ein Backfill von Hand) — und **das** ist eine Aussage wert.
 *
 * Bewusst hier und nicht an der Oberfläche: Dass der Cron 14 Tage weit zurückschaut,
 * ist Garmin-Fachlichkeit (ADR-0003).
 */
export function verschleppteTage(offen: string[], heute: string): string[] {
  const grenze = fensterStart(heute);
  return offen.filter((tag) => tag < grenze);
}

/**
 * Die Queue der Erstbefüllung aus den Bindings einer Umgebung — **der** eine Zugriff:
 * Worker (Consumer), Web-Adapter und MCP-Route holen sie hier, statt das untypisierte
 * Binding je für sich auf den Nachrichtentyp zu casten.
 */
export function erstbefuellungQueue(env: { ERSTBEFUELLUNG_QUEUE: Queue }): Queue<ErstbefuellungNachricht> {
  return env.ERSTBEFUELLUNG_QUEUE as Queue<ErstbefuellungNachricht>;
}

/** Was eine Nachricht der Queue trägt: einen Monat eines Auftrags. */
export interface ErstbefuellungNachricht extends ErstbefuellungMonat {
  userId: string;
  /** Der `begonnen` des Auftrags. */
  lauf: string;
}

export interface StartOptionen {
  kv: KVNamespace;
  queue: Queue<ErstbefuellungNachricht>;
  archive: ErstbefuellungArchive;
  userId: string;
  /** Heutiges Datum YYYY-MM-DD in der Zeitzone des Athleten. */
  heute: string;
  /** Nur für Tests: die Uhr. */
  jetzt?: Date;
  /** Nur diese Monate (`YYYY-MM`) einreihen, soweit in ihnen etwas fehlt. Default: alle. */
  nurMonate?: string[];
  /**
   * Der Zustand, den der Aufrufer schon gelesen hat (`leseErstbefuellung`, `null` heißt:
   * es gab noch keinen Auftrag). Fehlt er, liest der Start ihn selbst — übergeben wird er,
   * damit niemand den KV für denselben Aufruf zweimal fragt.
   */
  bisher?: ErstbefuellungLauf | null;
}

/**
 * Stößt die Erstbefüllung an: je Monat mit offenen Tagen eine Nachricht, die neuesten
 * zuerst, dazu der Auftrag im KV. Liefert den Zustand danach — den neuen oder den
 * schon laufenden Lauf —, oder `null`, wenn nichts fehlte und deshalb nichts
 * angestoßen wurde.
 *
 * **Die Sperre.** Läuft schon ein Lauf, wird nichts eingereiht. Read-then-Write ohne
 * CAS, weil KV keins hat, und KV ist *eventually consistent* — die Sperre ist kein
 * Mutex, sondern hält den Athleten ab, der eine halbe Minute später noch einmal
 * drückt. Was im Zweifel passiert, ist eine doppelte Nachricht je Monat, und die holt
 * nichts doppelt: Der Consumer läuft sequentiell und fragt vor jedem Abruf das stark
 * konsistente D1, was noch fehlt. Sobald der jüngere Auftrag im KV zu sehen ist,
 * überspringt der Consumer die Nachrichten des älteren, **soweit der jüngere dieselben
 * Monate enthält** — ein schmaler Auftrag für einen anderen Monat löst sie nicht ab. Ein abgebrochener Lauf
 * sperrt nicht; ein neuer Anstoß reiht dann nur die Monate ein, in denen noch etwas
 * fehlt.
 *
 * **Erst einreihen, dann den Auftrag schreiben.** Scheitert das Einreihen, steht kein
 * Auftrag im KV, der sechs Stunden lang „läuft" behauptete, ohne dass etwas liefe.
 * Scheitert umgekehrt das Schreiben, laufen die Nachrichten trotzdem; die Oberfläche
 * sieht den Lauf dann nicht, aber die Tage füllen sich.
 *
 * **Wirft** bei jedem Fehler — der Web-Adapter entscheidet, was der Athlet sieht.
 */
export async function starteErstbefuellung({
  kv,
  queue,
  archive,
  userId,
  heute,
  jetzt = new Date(),
  nurMonate,
  bisher: gelesen,
}: StartOptionen): Promise<ErstbefuellungLauf | null> {
  const bisher = gelesen !== undefined ? gelesen : await leseErstbefuellung(kv, userId, jetzt);
  if (bisher?.status === "laeuft") return bisher;

  // Einmal das ganze Jahr lesen statt je Monat: zwei D1-Abfragen statt 26.
  const mitOffenen = monateMitTagen(await offeneErstbefuellungsTage(archive, userId, heute), heute);
  const monate = erstbefuellungsMonate(heute)
    .filter((m) => !nurMonate || nurMonate.includes(m.monat))
    .filter((m) => mitOffenen.includes(m.monat));
  if (monate.length === 0) return null;

  const auftrag: ErstbefuellungAuftrag = {
    begonnen: jetzt.toISOString(),
    monate: monate.map((m) => m.monat),
  };
  await queue.sendBatch(
    monate.map((m) => ({ body: { userId, lauf: auftrag.begonnen, ...m } })),
  );
  await kv.put(erstbefuellungKey(userId), JSON.stringify(auftrag), {
    expirationTtl: ERSTBEFUELLUNG_AUFBEWAHRUNG_SEKUNDEN,
  });

  return erstbefuellungsStand(auftrag, new Map(), jetzt);
}

/**
 * Was das Nachladen beim Lesen bewirkt hat — das, was die Antwort dem Athleten sagt:
 * `angestossen` — ein neuer Lauf holt die Monate mit offenen Tagen;
 * `laeuft` — ein Lauf läuft schon, er holt es mit (kein zweiter);
 * `nichts` — es wurde nichts angestoßen (nichts im Fenster offen, oder der letzte Lauf
 * ist gescheitert und wird nicht ungefragt wiederholt).
 */
export type NachladenErgebnis = "angestossen" | "laeuft" | "nichts";

/** Die Monate (`YYYY-MM`) des Erstbefüllungs-Fensters, in die `tage` fallen — neueste zuerst. */
export function monateMitTagen(tage: string[], heute: string): string[] {
  return erstbefuellungsMonate(heute)
    .filter((m) => tage.some((d) => d >= m.start && d <= m.end))
    .map((m) => m.monat);
}

/**
 * Der Anstoß aus dem **Lesepfad** (Issue #113, Auslöser „Lesen mit Lücken"): Ein
 * Tool-Aufruf hat Tage gefunden, die sein Budget nicht mehr holen konnte, und überlässt
 * sie der Erstbefüllung — für genau die Monate, in denen `offeneTage` liegen und die im
 * Fenster stehen. Älteres bleibt dem Athleten und „noch einmal abrufen".
 *
 * Er teilt die Sperre mit dem Knopf und stört dessen Fälle nicht:
 * - **läuft** schon ein Lauf: nichts wird eingereiht, `laeuft`;
 * - **gescheitert** (kein Monat kam durch): kein stiller Neustart — jeder Lesezugriff
 *   liefe sonst wieder in dasselbe, das Garmin gerade ablehnt; der Knopf der Startseite
 *   bleibt der Weg, `nichts`;
 * - **abgebrochen**: wie ein Klick — fortgesetzt wird mit **allen** Monaten, in denen
 *   noch etwas fehlt, nicht nur mit denen der Frage. Ein auf diese Monate verengter
 *   Auftrag ersetzte den abgebrochenen im KV, und die Startseite verlöre, was dort noch
 *   offen ist;
 * - **fertig** oder noch nie gelaufen: ein schmaler Auftrag für die Monate der Frage.
 *
 * Wirft wie `starteErstbefuellung`; der Aufrufer im Lesepfad schluckt, denn die Daten
 * sind da und die Antwort wichtiger als der Anstoß.
 */
export async function starteNachladen(
  optionen: Omit<StartOptionen, "nurMonate"> & { offeneTage: string[] },
): Promise<NachladenErgebnis> {
  const { offeneTage, ...start } = optionen;
  const jetzt = start.jetzt ?? new Date();
  const bisher = await leseErstbefuellung(start.kv, start.userId, jetzt);
  if (bisher?.status === "laeuft") return "laeuft";
  if (bisher?.status === "gescheitert") return "nichts";

  const imFenster = offeneTage.filter((d) => d >= erstbefuellungStart(start.heute) && d <= start.heute);
  const nurMonate = monateMitTagen(imFenster, start.heute);
  if (nurMonate.length === 0) return "nichts";

  const lauf = await starteErstbefuellung({
    ...start,
    jetzt,
    bisher,
    ...(bisher?.status === "abgebrochen" ? {} : { nurMonate }),
  });
  return lauf ? "angestossen" : "nichts";
}

/**
 * Wie oft ein Monat versucht wird, bevor er als gescheitert gilt — gezählt über die
 * Zustellungen der Queue (`message.attempts`). Mit `wiederholungsPause` sind das gut
 * anderthalb Stunden: genug, um ein Rate-Limit oder eine Störung bei Garmin
 * auszusitzen, und kurz genug, dass der Athlet am selben Abend weiß, woran er ist.
 * `max_retries` der Queue liegt darüber, damit diese Zahl entscheidet und nicht die
 * Dead-Letter-Queue.
 */
export const ERSTBEFUELLUNG_VERSUCHE = 8;

/**
 * Wie viele neue Aktivitäten eine Nachricht höchstens herunterlädt. Jede kostet zwei
 * Abrufe bei Garmin, drei R2-Puts, einen D1-Write und das FIT-Parsing; 25 davon
 * bleiben samt Körperdaten (vier Abrufe, bis zu 31 Upserts) und Markierungen unter
 * rund 250 Subrequests und wenigen Sekunden CPU. Ein Monat mit mehr Einheiten
 * (Triathleten, Doppeltage) wird in einer neuen Nachricht fortgesetzt.
 */
export const ERSTBEFUELLUNG_AKTIVITAETEN_JE_NACHRICHT = 25;

/**
 * Pause vor dem nächsten Versuch eines Monats, in Sekunden: eine Minute, dann
 * verdoppelt, höchstens eine halbe Stunde. Garmin nennt keine Rate-Limits und
 * schickt kein `Retry-After`; wachsende Pausen sind die defensive Antwort darauf.
 */
export function wiederholungsPause(versuch: number): number {
  return Math.min(60 * 2 ** (Math.max(versuch, 1) - 1), 30 * 60);
}

/**
 * Was der Consumer mit der Nachricht tun soll:
 * `fertig` — bestätigen (auch: nichts zu tun, schon erledigt oder überholt);
 * `weiter` — bestätigen und den Monat als neue Nachricht fortsetzen;
 * `wiederholen` — nach der Pause noch einmal zustellen;
 * `gescheitert` — bestätigen, der Monat ist aufgegeben.
 */
export type MonatsErgebnis =
  | { art: "fertig" }
  | { art: "weiter" }
  | { art: "wiederholen"; pauseSekunden: number }
  | { art: "gescheitert" };

export interface MonatsOptionen {
  kv: KVNamespace;
  archive: ErstbefuellungArchive;
  nachricht: ErstbefuellungNachricht;
  /** Der wievielte Versuch dieser Zustellung, ab 1 (`message.attempts`). */
  versuch: number;
  /**
   * Nur für Tests: der Weg zu Garmin, die Uhr und die Log-Senken. Defaults sind der
   * echte Live-Pfad, `new Date()` und die Konsole.
   */
  buildClient?: (kv: KVNamespace, userId: string) => Promise<GarminClient>;
  fetchLive?: (client: GarminClient, start: string, end: string) => Promise<Koerperdaten[]>;
  jetzt?: () => Date;
  log?: (nachricht: string) => void;
  logFehler?: (nachricht: string) => void;
}

/**
 * Holt **einen Monat** — das, was eine Nachricht der Queue zu tun hat. Rein im Sinne
 * des Consumers: Er entscheidet nichts selbst, sondern setzt das Ergebnis in `ack`,
 * `retry` oder eine Folgenachricht um.
 *
 * Der Ablauf:
 * 1. **Überholt oder schon erledigt?** Steht im KV ein jüngerer Auftrag, **der den Monat
 *    enthält**, gehört die Nachricht zu einem abgelösten Lauf; der neue hat seine
 *    eigene, falls der Monat noch etwas braucht. Enthält er den Monat nicht (schmaler
 *    Auftrag des Lesepfads für andere Monate), holt niemand sonst ihn: weiter. Hat der Monat in diesem Lauf schon einen Abschluss, war die
 *    Nachricht doppelt zugestellt. Beides: bestätigen, nichts schreiben.
 * 2. **Was fehlt** (`fehlendeTage`) — die Idempotenz. Fehlt nichts, wird Garmin gar
 *    nicht gefragt.
 * 3. **Körperdaten** über den Hol-Lauf (ein Stück, vier Abrufe), **dann die
 *    Aktivitäten** des Monats — auch wenn die Körperdaten scheiterten, außer an einem 429 —, höchstens `ERSTBEFUELLUNG_AKTIVITAETEN_JE_NACHRICHT`,
 *    die neuesten zuerst; ein 429 bricht ab, statt die übrigen in dasselbe Limit zu
 *    schicken. Was bis dahin geschrieben ist, bleibt.
 * 4. Den **Monats-Stand** schreiben — genau einmal je Nachricht, auf den eigenen
 *    Schlüssel des Monats.
 *
 * Kein gültiger Key heißt sofort aufgeben (ohne Fehler-Marker: „fehlt"/„abgelaufen"
 * zeigt die Oberfläche aus dem KV). Lehnt Garmin den Key ab, ebenso, mit Marker —
 * jeder weitere Versuch liefe in dieselbe Ablehnung. Alles andere wird mit wachsender
 * Pause wiederholt, bis `ERSTBEFUELLUNG_VERSUCHE` erreicht ist.
 *
 * **Wirft** nur, wenn KV oder D1 selbst versagen — dann wiederholt die Queue nach
 * ihren eigenen Regeln und schiebt die Nachricht zuletzt in die Dead-Letter-Queue.
 */
export async function holeErstbefuellungsMonat({
  kv,
  archive,
  nachricht,
  versuch,
  buildClient = buildGarminClient,
  fetchLive,
  jetzt = () => new Date(),
  log = console.log,
  logFehler = console.error,
}: MonatsOptionen): Promise<MonatsErgebnis> {
  const { userId, lauf, monat, start, end } = nachricht;
  const etikett = `Erstbefüllung ${userId} ${monat}`;

  const [auftrag, standRoh] = await Promise.all([
    leseAuftrag(kv, userId),
    kv.get(monatsKey(userId, monat)),
  ]);
  // Nur überholt, wenn der jüngere Auftrag den Monat selbst enthält: Schmale Aufträge des
  // Lesepfads (ein einzelner Monat) lösen die Monate der übrigen nicht ab.
  if (auftrag && auftrag.begonnen > lauf && auftrag.monate.includes(monat)) {
    log(`${etikett}: überholt von einem jüngeren Auftrag`);
    return { art: "fertig" };
  }
  const bisher = parse<MonatsStand>(standRoh);
  // Der Stand eines jüngeren Laufs wird nie überschrieben: Sonst fiele dessen Monat
  // zurück auf „offen", und der jüngere Lauf hinge bis zum Stillstand auf „läuft".
  if (bisher && bisher.lauf > lauf) {
    log(`${etikett}: überholt von einem jüngeren Auftrag`);
    return { art: "fertig" };
  }
  const eigenerStand = bisher?.lauf === lauf ? bisher : null;
  if (eigenerStand && eigenerStand.status !== "wartet") return { art: "fertig" };

  let geschrieben = eigenerStand?.geschrieben ?? 0;
  let importiert = eigenerStand?.importiert ?? 0;

  const schreibe = async (status: MonatsStatus): Promise<void> => {
    const stand: MonatsStand = {
      lauf,
      status,
      versuche: versuch,
      aktualisiert: jetzt().toISOString(),
      geschrieben,
      importiert,
    };
    await kv.put(monatsKey(userId, monat), JSON.stringify(stand), {
      expirationTtl: ERSTBEFUELLUNG_AUFBEWAHRUNG_SEKUNDEN,
    });
  };

  const nochmal = async (grund: string): Promise<MonatsErgebnis> => {
    if (versuch >= ERSTBEFUELLUNG_VERSUCHE) {
      logFehler(`${etikett}: aufgegeben nach ${versuch} Versuchen (${grund})`);
      await schreibe("gescheitert");
      return { art: "gescheitert" };
    }
    logFehler(`${etikett}: Versuch ${versuch} — ${grund}`);
    await schreibe("wartet");
    return { art: "wiederholen", pauseSekunden: wiederholungsPause(versuch) };
  };

  const offen = await fehlendeTage(archive, userId, start, end);
  if (offen.koerperdaten.length === 0 && offen.aktivitaeten.length === 0) {
    await schreibe("fertig");
    return { art: "fertig" };
  }

  let client: GarminClient;
  try {
    client = await buildClient(kv, userId);
  } catch (err) {
    if (!(err instanceof GarminKeyFehlt)) throw err;
    logFehler(`${etikett}: ${err.message}`);
    await schreibe("gescheitert");
    return { art: "gescheitert" };
  }

  // Wie viele Körperdaten-Tage gescheitert sind — ein Rate-Limit beendet den Versuch,
  // jeder andere Fehler lässt die Aktivitäten trotzdem laufen.
  let koerperdatenGescheitert = 0;

  if (offen.koerperdaten.length > 0) {
    const bilanz = await holeKoerperdatenTage({
      kv,
      archiv: archive.koerperdaten,
      userId,
      tage: offen.koerperdaten,
      etikett,
      buildClient: async () => client,
      fetchLive: fetchLive ?? fetchKoerperdatenLive,
      log,
      logFehler,
    });
    geschrieben += bilanz.geschrieben;
    if (bilanz.keyAbgelehnt) {
      await schreibe("gescheitert");
      return { art: "gescheitert" };
    }
    koerperdatenGescheitert = bilanz.gescheitert.length;
    // Ein Rate-Limit träfe die Aktivitäten genauso — dann gleich der nächste Versuch.
    // Jeder andere Fehler (eine Störung, ein Zeitraum, den Garmin nicht liefert) soll
    // die Aktivitäten nicht mitnehmen: Für die Bestandsathleten sind sie der Grund
    // des ganzen Laufs.
    if (koerperdatenGescheitert > 0 && bilanz.rateLimit) {
      return nochmal(`${koerperdatenGescheitert} Körperdaten-Tage gescheitert (429)`);
    }
  }

  if (offen.aktivitaeten.length > 0) {
    let bilanz: ImportBilanz;
    try {
      bilanz = await importiereAktivitaeten({
        quelle: client,
        store: archive.aktivitaeten,
        userId,
        start,
        end,
        tage: offen.aktivitaeten,
        hoechstens: ERSTBEFUELLUNG_AKTIVITAETEN_JE_NACHRICHT,
        abbruchBeiRateLimit: true,
        logFehler,
        // Zählt mit, damit ein 429 mittendrin die schon geschriebenen nicht verliert.
        beiImport: () => {
          importiert++;
        },
      });
    } catch (err) {
      if (err instanceof GarminKeyUngueltig) {
        logFehler(`${etikett}: ${err.message}`);
        await meldeFehler(kv, userId, "garmin", garminFehlerMeldung(err));
        await schreibe("gescheitert");
        return { art: "gescheitert" };
      }
      return nochmal(`Aktivitäten: ${(err as Error).message}`);
    }
    log(
      `${etikett} Aktivitäten: ${bilanz.gefunden} gefunden, ${bilanz.importiert} importiert, ` +
        `${bilanz.gescheitert.length} gescheitert` +
        (bilanz.aufgeschoben ? `, ${bilanz.aufgeschoben} aufgeschoben` : ""),
    );
    // Vorankommen schlägt Scheitern: Hat diese Nachricht etwas geschafft und liegt noch
    // mehr bereit, geht es ohne Fehlversuch weiter. Sonst verbrauchte eine einzelne
    // kaputte Aktivität in einem großen Monat bei jeder Nachricht einen Versuch.
    if (bilanz.aufgeschoben && bilanz.importiert > 0) {
      await schreibe("wartet");
      return { art: "weiter" };
    }
    if (bilanz.gescheitert.length > 0) {
      return nochmal(`${bilanz.gescheitert.length} Aktivitäten gescheitert`);
    }
    if (bilanz.aufgeschoben) {
      await schreibe("wartet");
      return { art: "weiter" };
    }
  }

  if (koerperdatenGescheitert > 0) {
    return nochmal(`${koerperdatenGescheitert} Körperdaten-Tage gescheitert`);
  }

  await schreibe("fertig");
  return { art: "fertig" };
}

/** Ob eine Nachricht der Queue einen Monat beschreibt — was nicht passt, wird verworfen. */
function istNachricht(body: unknown): body is ErstbefuellungNachricht {
  const n = body as Partial<ErstbefuellungNachricht> | null;
  return (
    typeof n === "object" &&
    n !== null &&
    typeof n.userId === "string" &&
    typeof n.lauf === "string" &&
    typeof n.monat === "string" &&
    typeof n.start === "string" &&
    typeof n.end === "string"
  );
}

export interface ConsumerOptionen {
  kv: KVNamespace;
  /** Dieselbe Queue — für die Fortsetzung eines Monats als neue Nachricht. */
  queue: Queue<ErstbefuellungNachricht>;
  archive: ErstbefuellungArchive;
  /** Nur für Tests: der Monat selbst. */
  holeMonat?: (optionen: MonatsOptionen) => Promise<MonatsErgebnis>;
  log?: (nachricht: string) => void;
  logFehler?: (nachricht: string) => void;
}

/**
 * Der **Consumer** der Erstbefüllungs-Queue: jede Nachricht ein Monat, nacheinander,
 * und das Ergebnis in die Sprache der Queue übersetzt.
 *
 * - `fertig`, `gescheitert` → `ack`.
 * - `wiederholen` → `retry` mit der Pause aus `wiederholungsPause`; `message.attempts`
 *   zählt dabei hoch und ist der `versuch` der nächsten Zustellung.
 * - `weiter` → der Monat geht als **neue** Nachricht hinten in die Queue, die alte wird
 *   bestätigt. Nicht `retry`: Eine Fortsetzung ist Fortschritt, kein Fehlversuch, und
 *   zählte sonst gegen `ERSTBEFUELLUNG_VERSUCHE`.
 * - Wirft der Monat (KV oder D1 versagen), wird ebenfalls mit Pause wiederholt; nach
 *   `max_retries` landet die Nachricht in der Dead-Letter-Queue, und der Lauf gilt
 *   nach `ERSTBEFUELLUNG_STILLSTAND_MS` als abgebrochen — fortsetzbar per Knopf.
 *
 * **Wirft nie**: Jede Nachricht wird einzeln quittiert, ein Fehler in der einen
 * wiederholt nicht die anderen.
 */
export async function verarbeiteErstbefuellung(
  batch: MessageBatch<unknown>,
  {
    kv,
    queue,
    archive,
    holeMonat = holeErstbefuellungsMonat,
    log = console.log,
    logFehler = console.error,
  }: ConsumerOptionen,
): Promise<void> {
  for (const message of batch.messages) {
    if (!istNachricht(message.body)) {
      logFehler(`Erstbefüllung: Nachricht ${message.id} verworfen, kein Monat`);
      message.ack();
      continue;
    }
    const nachricht = message.body;
    try {
      const ergebnis = await holeMonat({
        kv,
        archive,
        nachricht,
        versuch: message.attempts,
        log,
        logFehler,
      });
      switch (ergebnis.art) {
        case "wiederholen":
          message.retry({ delaySeconds: ergebnis.pauseSekunden });
          break;
        case "weiter":
          await queue.send(nachricht);
          message.ack();
          break;
        default:
          message.ack();
      }
    } catch (err) {
      logFehler(
        `Erstbefüllung ${nachricht.userId} ${nachricht.monat}: ${(err as Error).message}`,
      );
      message.retry({ delaySeconds: wiederholungsPause(message.attempts) });
    }
  }
}
