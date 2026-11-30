/**
 * Die **Erstbefüllung**: die letzten 30 Tage Körperdaten, direkt nachdem ein Athlet
 * seine Garmin-Verbindung hergestellt hat (Issue #48).
 *
 * Warum es sie gibt: Ein frisch verbundenes Konto hat noch gar kein Archiv. Bis zum
 * nächsten Cron-Lauf um 5 Uhr morgens sähe das Dashboard genauso aus wie eine kaputte
 * Verbindung — leer. Der Athlet erfährt heute nur, wenn etwas **schief**ging (der
 * Fehler-Marker); gelingt es, sieht es aus wie nichts. Die Erstbefüllung ist der
 * einzige Weg, ihm sofort zu zeigen, dass die Verbindung trägt.
 *
 * Abgrenzung, weil es drei ähnliche Läufe gibt:
 * - **Erstbefüllung** (hier) — einmalig 30 Tage, nach dem Verbinden, wiederholbar.
 * - **Nachlauf** (`koerperdatenNachlauf`) — das 14-Tage-Lückenfenster des nächtlichen
 *   Crons, das die laufende Historie lückenlos hält.
 * - **Backfill** (`scripts/backfill-koerperdaten.ts`) — der bewusste, unbegrenzte Lauf
 *   von Hand.
 *
 * Sie läuft im Hintergrund (`waitUntil`), also sieht niemand zu — und es gibt keine
 * Zustellgarantie. Deshalb ist sie **wiederholbar** und hinterlässt einen
 * **beobachtbaren Zustand**: Ohne ihn könnte die Oberfläche „lädt gerade" nicht von
 * „verbunden, aber leer" unterscheiden, und ein doppelt ausgelöster Lauf gegen ein
 * ratelimitetes Garmin ist genau der Fehler, der sonst passiert.
 *
 * Seit ADR-0004 holt sie über die Range-Endpunkte der Personal API: 30 Tage passen in
 * **ein** Stück, also vier Abrufe plus ein Token-Tausch statt rund 150 Subrequests.
 * Die Pause zwischen den Stücken bleibt für den Fall, dass ein Lauf mehrere hat.
 *
 * Seit ADR-0004 nimmt sie die **Aktivitäten** desselben Fensters mit (Issue #77). Die
 * zählen nicht in ihren Zustand: Der beschreibt die Körperdaten, an denen Startseite
 * und Knopf hängen, und ein gescheiterter Aktivitäts-Import holt der nächste Cron bzw.
 * Read-Through ohnehin nach. Deshalb kommen sie **nach** dem Abschluss des Zustands
 * und höchstens `ERSTBEFUELLUNG_AKTIVITAETEN` an der Zahl (Issue #81) — das Zeitfenster
 * von `waitUntil` reicht nicht für einen ganzen Monat Import. Damit auch ein Athlet
 * mit vollständigen Körperdaten seine Aktivitäten bekommt, fragt der Web-Adapter vor
 * dem Anstoßen beide Seiten (`offeneAktivitaetsTage`).
 */

import { meldeFehler } from "../verbindungen.js";
import type { AktivitaetStore } from "./aktivitaetImport.js";
import { holeAktivitaetenZeitraum } from "./aktivitaetenZeitraum.js";
import type { Koerperdaten } from "./formatKoerperdaten.js";
import type { GarminClient } from "./garminClient.js";
import { GarminKeyFehlt } from "./garminZugang.js";
import { holeKoerperdatenTage } from "./koerperdatenHolLauf.js";
import { garminFehlerMeldung } from "./koerperdatenLive.js";
import { addDays, fensterStart } from "./koerperdatenNachlauf.js";
import type { KoerperdatenStore } from "./koerperdatenReadThrough.js";

/**
 * Wie weit die Erstbefüllung zurückgeht. Ein Monat ist genug, um im Dashboard einen
 * Verlauf zu sehen statt einzelner Punkte, und klein genug, um in einen
 * Hintergrundlauf zu passen. Wer mehr Historie will, fährt einen Backfill.
 */
export const ERSTBEFUELLUNG_FENSTER_TAGE = 30;

/**
 * Pause zwischen zwei Stücken. Garmin veröffentlicht keine Rate-Limits (ADR-0004) —
 * Abrufe ohne Luft dazwischen sind der schnellste Weg zu einem 429, und ein 429 mitten
 * in der Erstbefüllung sieht für den Athleten aus wie eine kaputte Verbindung. Bei 30
 * Tagen (ein Stück) greift sie nicht.
 */
export const ERSTBEFUELLUNG_PAUSE_MS = 1000;

/**
 * Wie lange ein als *laufend* markierter Lauf die Wiederholung sperrt. Ein
 * Hintergrundlauf kann verschwinden, ohne sich abzumelden (Worker beendet, Deploy
 * dazwischen) — ohne Ablauf bliebe das Konto dann für immer im Zustand „lädt gerade"
 * und der Knopf wäre tot. Großzügiger als der erwartete Lauf (40–60 s), damit die
 * Sperre nicht mitten in einem gesunden Lauf aufgeht.
 */
export const ERSTBEFUELLUNG_LAUF_TTL_SEKUNDEN = 15 * 60;

/**
 * Mindestabstand zwischen der Reservierung und dem Abschluss — beides schreibt
 * **denselben** KV-Schlüssel, und KV erlaubt *einen Schreibvorgang pro Sekunde und
 * Schlüssel*. Zwei Schreibvorgänge innerhalb derselben Sekunde können dazu führen, dass
 * der zweite verlorengeht.
 *
 * Genau das war der Zustand, in dem die Startseite hängenblieb: Ein Lauf, der nichts zu
 * holen hat, ist in Millisekunden durch — „läuft" und „fertig" fallen in dieselbe
 * Sekunde, „fertig" verschwindet, und der Athlet sieht bis zum Ablauf der TTL einen
 * Ladehinweis über vollständigen Daten. Der Lauf wartet deshalb, bevor er sich
 * abmeldet; es kostet nur Wall-Clock in einem Hintergrundlauf, dem ohnehin niemand
 * zusieht.
 */
export const ERSTBEFUELLUNG_SCHREIBABSTAND_MS = 1100;

/**
 * Wie viele Aktivitäten die Erstbefüllung höchstens herunterlädt (Issue #81). Jede
 * kostet zwei Abrufe bei Garmin, drei R2-Puts, einen D1-Write und das FIT-Parsing —
 * 25 bis 40 davon brauchen leicht über eine Minute, `waitUntil` lebt nach der Antwort
 * aber nur rund 30 Sekunden. 15 decken die letzten zwei Wochen eines fleißigen
 * Läufers; den Rest holen Read-Through und Cron, die neuesten zuerst.
 */
export const ERSTBEFUELLUNG_AKTIVITAETEN = 15;

/** Der KV-Eintrag, in dem der Zustand des letzten Laufs steht. */
export function erstbefuellungKey(userId: string): string {
  return `user:${userId}:garmin:erstbefuellung`;
}

/**
 * `laeuft` — es wird gerade geholt, ein zweiter Lauf startet nicht. `fertig` — durch,
 * die Zahlen sagen, was dabei herauskam (auch 0 geschriebene Tage ist ein Ergebnis:
 * dann war alles schon da). `gescheitert` — kein einziger Tag kam durch; dazu steht
 * der Fehler-Marker der Verbindung.
 */
export type ErstbefuellungStatus = "laeuft" | "fertig" | "gescheitert";

/**
 * Der beobachtbare Zustand eines Laufs — das, was die Oberfläche liest. Bewusst nur
 * Zahlen und Zeitstempel: rohe Fehlermeldungen gehören ins Log, die Ansage an den
 * Athleten steht im Fehler-Marker.
 */
export interface ErstbefuellungLauf {
  status: ErstbefuellungStatus;
  /** ISO-Zeitstempel des Beginns. */
  begonnen: string;
  /** ISO-Zeitstempel des Endes; fehlt, solange der Lauf läuft. */
  beendet?: string;
  /** Wie viele Tage dieser Lauf zu holen hatte. */
  offen: number;
  /** Wie viele davon im Archiv gelandet sind. */
  geschrieben: number;
  /** Wie viele davon scheiterten. */
  gescheitert: number;
}

export interface ErstbefuellungFensterOptions {
  /** Die bereits archivierten Zeilen des Fensters, in beliebiger Reihenfolge. */
  vorhanden: Koerperdaten[];
  /** Heutiges Datum YYYY-MM-DD in der Zeitzone des Athleten. */
  heute: string;
}

/** Der Anfang des Fensters, das die Erstbefüllung betrachtet — 30 Tage bis heute. */
export function erstbefuellungStart(heute: string): string {
  return addDays(heute, -(ERSTBEFUELLUNG_FENSTER_TAGE - 1));
}

/**
 * Die Tage, die dieser Lauf holen soll — aufsteigend.
 *
 * Genau eine Regel: **ohne Archivzeile wird geholt, mit Archivzeile nicht.** Anders als
 * der Nachlauf frischt die Erstbefüllung nichts auf — sie füllt den Bereich, den ein
 * neues Konto noch gar nicht hat. Heute ist dabei, weil der Athlet gerade hinschaut und
 * ein Zwischenstand von heute Morgen mehr zeigt als eine Lücke; der Cron schreibt ihn
 * morgen früh ohnehin neu (ADR-0002).
 *
 * Dass ein vorhandener Tag nie noch einmal abgerufen wird, ist beim wiederholten Lauf
 * das Wesentliche: Ein zweiter Versuch nach einem Abbruch holt nur den Rest, statt ein
 * ratelimitetes Garmin ein zweites Mal durch dieselben 30 Tage zu schicken.
 */
export function erstzubefuellendeTage({
  vorhanden,
  heute,
}: ErstbefuellungFensterOptions): string[] {
  const archiviert = new Set(vorhanden.map((d) => d.date));
  const tage: string[] = [];

  for (let d = erstbefuellungStart(heute); d <= heute; d = addDays(d, 1)) {
    if (!archiviert.has(d)) tage.push(d);
  }

  return tage;
}

/**
 * Was ein Lauf **jetzt** zu holen hätte — der Blick ins Archiv, einmal ausgeschrieben.
 *
 * Zwei Aufrufer, und der zweite ist der Punkt: Der Web-Adapter stellt diese Frage
 * **vor** der Reservierung, um gar keinen Lauf anzustoßen, wenn nichts offen ist. Ein
 * Lauf ohne Arbeit hinterlässt sonst nur ein „läuft gerade" im KV, das er im selben
 * Atemzug wieder zurücknehmen muss — und genau diese beiden Schreibvorgänge sind es,
 * die KV pro Sekunde nicht beide annimmt.
 */
export async function offeneErstbefuellungsTage(
  archiv: KoerperdatenStore,
  userId: string,
  heute: string,
): Promise<string[]> {
  const vorhanden = await archiv.readRange(
    userId,
    erstbefuellungStart(heute),
    heute,
  );
  return erstzubefuellendeTage({ vorhanden, heute });
}

/**
 * Die Tage des Erstbefüllungs-Fensters, deren Aktivitäten noch nie abgefragt wurden.
 * Für den Web-Adapter: Ein Athlet, dessen Körperdaten der Cron längst gefüllt hat,
 * hätte sonst nie einen Grund für einen Lauf — und bekäme seine Aktivitäten nur über
 * das 14-Tage-Fenster des Crons.
 */
export async function offeneAktivitaetsTage(
  aktivitaeten: Pick<AktivitaetStore, "abgefragteTage">,
  userId: string,
  heute: string,
): Promise<string[]> {
  const start = erstbefuellungStart(heute);
  const abgefragt = await aktivitaeten.abgefragteTage(userId, start, heute);
  const offen: string[] = [];
  for (let d = start; d <= heute; d = addDays(d, 1)) {
    if (!abgefragt.has(d)) offen.push(d);
  }
  return offen;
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
 * ist Garmin-Fachlichkeit (ADR-0003). Eine Vue-Komponente, die eine eigene Zahl dagegen
 * hielte, hinge beim nächsten Verstellen des Fensters schief.
 */
export function verschleppteTage(offen: string[], heute: string): string[] {
  const grenze = fensterStart(heute);
  return offen.filter((tag) => tag < grenze);
}

/** Der Zustand des letzten Laufs; unlesbares gilt als keiner. */
export async function leseErstbefuellung(
  kv: KVNamespace,
  userId: string,
): Promise<ErstbefuellungLauf | null> {
  const roh = await kv.get(erstbefuellungKey(userId));
  if (!roh) return null;
  try {
    return JSON.parse(roh) as ErstbefuellungLauf;
  } catch {
    return null;
  }
}

/** Schreibt den Zustand; der laufende bekommt eine TTL, damit er nicht ewig sperrt. */
async function schreibeLauf(
  kv: KVNamespace,
  userId: string,
  lauf: ErstbefuellungLauf,
): Promise<void> {
  await kv.put(
    erstbefuellungKey(userId),
    JSON.stringify(lauf),
    lauf.status === "laeuft"
      ? { expirationTtl: ERSTBEFUELLUNG_LAUF_TTL_SEKUNDEN }
      : undefined,
  );
}

/**
 * Reserviert den Lauf: schreibt den Zustand `laeuft`, wenn keiner läuft.
 *
 * Bewusst ein eigener, **wartbarer** Schritt neben der Ausführung. Der Aufrufer im Web
 * stößt den Lauf im Hintergrund an und antwortet sofort — ohne diese Trennung müsste
 * er antworten, bevor der Zustand geschrieben ist, und die Oberfläche fragte den
 * Fortschritt eines Laufs ab, von dem im KV noch nichts steht. Genau das Loch, in dem
 * ein zweiter Klick landet.
 *
 * Read-then-Write ohne CAS, weil KV keins hat — und KV ist obendrein *eventually
 * consistent*: Ein Lesen kann den gerade geschriebenen Zustand bis zu einer Minute
 * lang noch nicht sehen. Die Sperre ist also **kein Mutex**, sondern hält den Fall ab,
 * für den sie da ist: den Athleten, der eine halbe Minute später noch einmal drückt,
 * weil er nichts passieren sieht.
 *
 * Was im Zweifel passiert, ist ein doppelter Lauf, kein kaputter Zustand — und auch
 * der bleibt begrenzt, weil D1 stark konsistent ist: Der zweite Lauf sieht die vom
 * ersten schon geschriebenen Tage im Archiv und überspringt sie. Für einen Knopf, den
 * ein einzelner Mensch drückt, ist das der richtige Preis; ein echter Mutex bräuchte
 * einen Durable Object, den dieses Deployable bewusst nicht mehr hat (ADR-0007).
 */
export async function reserviereErstbefuellung(
  kv: KVNamespace,
  userId: string,
): Promise<{ reserviert: boolean; lauf: ErstbefuellungLauf }> {
  const laufend = await leseErstbefuellung(kv, userId);
  if (laufend?.status === "laeuft") {
    return { reserviert: false, lauf: laufend };
  }

  const lauf: ErstbefuellungLauf = {
    status: "laeuft",
    begonnen: new Date().toISOString(),
    offen: 0,
    geschrieben: 0,
    gescheitert: 0,
  };
  await schreibeLauf(kv, userId, lauf);
  return { reserviert: true, lauf };
}

export interface ErstbefuellungOptions {
  kv: KVNamespace;
  /** Dieselbe Archiv-Schnittstelle wie im Read-through; `KoerperdatenArchive` erfüllt sie. */
  archiv: KoerperdatenStore;
  /**
   * Das Aktivitäten-Archiv; ohne holt der Lauf nur Körperdaten. Der Web-Adapter reicht
   * es immer herein.
   */
  aktivitaeten?: AktivitaetStore;
  userId: string;
  /** Heutiges Datum YYYY-MM-DD in der Zeitzone des Athleten. */
  heute: string;
  /**
   * Nur für Tests: der Weg zu Garmin, die Pause und die Log-Senken. Defaults sind der
   * echte Live-Pfad, eine Sekunde und die Konsole — injiziert, damit ein Testlauf
   * weder Garmin anruft noch dreißig Sekunden schläft.
   */
  buildClient?: (kv: KVNamespace, userId: string) => Promise<GarminClient>;
  fetchLive?: (client: GarminClient, start: string, end: string) => Promise<Koerperdaten[]>;
  pauseMs?: number;
  warte?: (ms: number) => Promise<void>;
  log?: (nachricht: string) => void;
  logFehler?: (nachricht: string) => void;
}

/**
 * Führt einen **bereits reservierten** Lauf aus: holen, upserten, Zustand
 * fortschreiben.
 *
 * Zwei Schritte und keine bequeme Klammer darum: Der einzige Aufrufer reserviert im
 * Request und führt im Hintergrund aus, und eine Komplett-Funktion daneben wäre eine,
 * die nur Tests je aufrufen — ein zweiter Weg durch dieselbe Fachlichkeit, der beim
 * ersten Bruch nicht mitgeprüft wird.
 *
 * Fehler bleiben lokal wie im Cron: Ein gescheiterter Tag blockiert die übrigen nicht.
 * Der Fehler-Marker wird asymmetrisch gesetzt — ein geschriebener Tag beweist, dass die
 * Verbindung trägt; kaputt ist sie erst, wenn kein einziger Tag durchkam.
 */
export async function fuehreErstbefuellungAus({
  kv,
  archiv,
  aktivitaeten,
  userId,
  heute,
  begonnen,
  buildClient,
  fetchLive,
  pauseMs = ERSTBEFUELLUNG_PAUSE_MS,
  warte = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = console.log,
  logFehler = console.error,
}: ErstbefuellungOptions & {
  /** Der Zeitstempel aus der Reservierung — damit der Zustand nicht neu anfängt. */
  begonnen: string;
}): Promise<ErstbefuellungLauf> {
  let lauf: ErstbefuellungLauf;
  // Nur wenn der Körperdaten-Teil überhaupt einen Client bekam, lohnt der Aktivitäts-Teil.
  let mitAktivitaeten = false;

  try {
    // Noch einmal gelesen, obwohl der Web-Adapter schon geplant hat: Diese Funktion
    // bleibt für sich allein lauffähig — ein Lauf, der seine Tage von außen gereicht
    // bekäme, holte beim nächsten Aufrufer irgendwann die falschen.
    const offen = await offeneErstbefuellungsTage(archiv, userId, heute);

    // Erst die Sperre steht, dann wird angerufen: Scheitert schon der Client-Aufbau
    // (kein gültiger Key), wirft der Hol-Lauf in den `catch` unten.
    //
    // Die Schleife samt Fehlersammlung, Marker-Regel und Bilanzzeile teilt sie sich
    // mit dem Cron (Issue #55). Eigen ist nur die Pause.
    const { geschrieben, gescheitert } = await holeKoerperdatenTage({
      kv,
      archiv,
      userId,
      tage: offen,
      etikett: "Erstbefüllung",
      pauseMs,
      buildClient,
      fetchLive,
      warte,
      log,
      logFehler,
    });

    mitAktivitaeten = true;
    lauf = {
      // Kein einziger Tag durchgekommen, obwohl welche offen waren: Für den Athleten
      // ist das ein Fehlschlag, auch wenn technisch jeder Tag einzeln scheiterte.
      status: geschrieben === 0 && gescheitert.length > 0 ? "gescheitert" : "fertig",
      begonnen,
      beendet: new Date().toISOString(),
      offen: offen.length,
      geschrieben,
      gescheitert: gescheitert.length,
    };
  } catch (err) {
    // Vor dem ersten Tag gescheitert — Archiv nicht lesbar oder kein gültiger Key. Der Lauf bricht nichts anderes ab: Er hinterlässt den Fehler-Marker
    // und einen Zustand, an dem der Athlet sieht, dass er es noch einmal versuchen kann.
    logFehler(`Erstbefüllung ${userId}: ${(err as Error).message}`);
    // Ohne gültigen Key ging kein Aufruf raus — „fehlt" bzw. „abgelaufen" zeigt die
    // Oberfläche aus dem KV, ein Marker sagte nur dasselbe ungenauer.
    if (!(err instanceof GarminKeyFehlt)) {
      await meldeFehler(kv, userId, "garmin", garminFehlerMeldung(err));
    }
    lauf = {
      status: "gescheitert",
      begonnen,
      beendet: new Date().toISOString(),
      offen: 0,
      geschrieben: 0,
      gescheitert: 0,
    };
  }

  // Erst Luft zur Reservierung, dann abmelden: Beides schreibt denselben Schlüssel, und
  // KV nimmt pro Sekunde nur einen Schreibvorgang je Schlüssel an. Ein schneller Lauf
  // (nichts offen, oder gleich am Client-Aufbau gescheitert) verlöre sonst seinen
  // Abschluss und bliebe für die Oberfläche bis zum Ablauf der TTL „am Laufen".
  const seitBeginn = Date.now() - Date.parse(begonnen);
  const rest = ERSTBEFUELLUNG_SCHREIBABSTAND_MS - seitBeginn;
  if (Number.isFinite(rest) && rest > 0) await warte(rest);

  await schreibeLauf(kv, userId, lauf);

  // Die Aktivitäten derselben 30 Tage, heute eingeschlossen — **nach** dem Abschluss
  // des Zustands (Issue #81): Der beschreibt die Körperdaten, und ein Hintergrundlauf,
  // der mitten in den Aktivitäten endet, ließe ihn sonst bis zum Ablauf der TTL auf
  // `laeuft` stehen. Wirft nie und färbt den Zustand nicht.
  if (aktivitaeten && mitAktivitaeten) {
    await holeAktivitaetenZeitraum({
      kv,
      store: aktivitaeten,
      userId,
      start: erstbefuellungStart(heute),
      end: heute,
      etikett: "Erstbefüllung Aktivitäten",
      hoechstens: ERSTBEFUELLUNG_AKTIVITAETEN,
      buildClient,
      log,
      logFehler,
    });
  }

  return lauf;
}
