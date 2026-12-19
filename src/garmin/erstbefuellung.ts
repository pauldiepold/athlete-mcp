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
 * - **Nachlauf** (`koerperdatenNachlauf`) — das 14-Tage-Lückenfenster des nächtlichen
 *   Crons, das die laufende Historie lückenlos hält.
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

import type { AktivitaetStore } from "./aktivitaetImport.js";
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

/** Was in einem Zeitraum fehlt, je Datentyp. */
export interface OffeneTage {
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
export async function offeneTage(
  archive: ErstbefuellungArchive,
  userId: string,
  start: string,
  end: string,
): Promise<OffeneTage> {
  const koerperdaten = await archive.koerperdaten.vorhandeneTage(userId, start, end);
  const aktivitaeten = await archive.aktivitaeten.abgefragteTage(userId, start, end);
  const offen: OffeneTage = { koerperdaten: [], aktivitaeten: [] };
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (!koerperdaten.has(d)) offen.koerperdaten.push(d);
    if (!aktivitaeten.has(d)) offen.aktivitaeten.push(d);
  }
  return offen;
}

/** Jeder Tag, dem einer der beiden Datentypen fehlt — aufsteigend. */
function vereinigt(offen: OffeneTage): string[] {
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
  return vereinigt(await offeneTage(archive, userId, erstbefuellungStart(heute), heute));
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
 * konsistente D1, was noch fehlt. Ein abgebrochener Lauf sperrt nicht; ein neuer
 * Anstoß reiht dann nur die Monate ein, in denen noch etwas fehlt.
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
}: StartOptionen): Promise<ErstbefuellungLauf | null> {
  const bisher = await leseErstbefuellung(kv, userId, jetzt);
  if (bisher?.status === "laeuft") return bisher;

  // Einmal das ganze Jahr lesen statt je Monat: zwei D1-Abfragen statt 26.
  const offen = new Set(await offeneErstbefuellungsTage(archive, userId, heute));
  const monate = erstbefuellungsMonate(heute).filter((m) =>
    [...offen].some((d) => d >= m.start && d <= m.end),
  );
  if (monate.length === 0) return null;

  const auftrag: ErstbefuellungAuftrag = {
    begonnen: jetzt.toISOString(),
    monate: monate.map((m) => m.monat),
  };
  await queue.sendBatch(
    monate.map((m) => ({ body: { userId, lauf: auftrag.begonnen, ...m } })),
  );
  await kv.put(erstbefuellungKey(userId), JSON.stringify(auftrag));

  return erstbefuellungsStand(auftrag, new Map(), jetzt);
}
