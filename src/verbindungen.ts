/**
 * Die **Verbindungen** eines Athleten zu seinen **Datenquellen** — Final Surge und
 * Garmin (Issue #44).
 *
 * Begriffe, seit diesem Issue scharf: *Connector* ist ausschließlich das, was Claude
 * hat (der MCP-Zugang aus Issue #43). Was der Athlet in den Einstellungen einrichtet,
 * ist eine **Verbindung** zu einer **Datenquelle**. Beides „Connector" zu nennen, wie
 * es die Vorarbeit tat, verwirrt spätestens in der Oberfläche.
 *
 * Der Zustand einer Verbindung hat **zwei** Quellen, und das ist der Kern dieses
 * Moduls:
 *
 * - *Verbunden* wird **abgeleitet** — aus dem Vorhandensein der Per-Athleten-Einträge
 *   im KV. Eine reine Funktion über einen gegebenen Satz Schlüssel, mehr nicht.
 * - *Kaputt* wird **beobachtet** — ein gescheiterter echter Aufruf setzt einen
 *   Fehler-Marker, ein erfolgreicher löscht ihn.
 *
 * Ohne den zweiten Zustand zeigte die Oberfläche „verbunden", während Claude scheitert:
 * Ob ein Passwort noch stimmt und ob Garmin einen Key noch annimmt, weiß man erst beim
 * Benutzen. Ein Eintrag im KV beweist nur, dass jemand einmal etwas eingerichtet hat.
 *
 * Bewusst nur Web-APIs, damit das Modul ohne @types/node neben dem Worker-Code
 * typecheckt. `src/` bleibt Domänen-Bibliothek ohne Framework-Bezug.
 */

import { leseGarminEintrag, leseGarminZugang, schreibeGarminZugang } from "./garmin/garminZugang.js";
import type { GarminZugang } from "./garmin/garminZugang.js";
import { istAbgelaufen, keyAbgelaufenAm } from "./garmin/keyAblauf.js";

/** Die Datenquellen, zu denen ein Athlet eine Verbindung herstellt. */
export type Datenquelle = "finalsurge" | "garmin";

export const DATENQUELLEN: readonly Datenquelle[] = ["finalsurge", "garmin"];

/** Wie die Datenquellen in der Oberfläche und in Tool-Antworten heißen. */
export const DATENQUELLE_NAMEN: Record<Datenquelle, string> = {
  finalsurge: "Final Surge",
  garmin: "Garmin",
};

/**
 * `fehlt` — nie eingerichtet. `verbunden` — eingerichtet und zuletzt tragfähig.
 * `kaputt` — eingerichtet, aber der letzte echte Aufruf ist gescheitert.
 */
export type VerbindungsZustand = "fehlt" | "verbunden" | "kaputt";

/**
 * Der Fehler-Marker einer kaputten Verbindung. `meldung` ist **für den Athleten**
 * geschrieben und wird so angezeigt — interne Details (KV-Schlüssel, HTTP-Rohtexte)
 * gehören nicht hinein.
 */
export interface FehlerMarker {
  meldung: string;
  /** ISO-Zeitstempel des gescheiterten Aufrufs. */
  seit: string;
}

/** Eine Verbindung, wie die Oberfläche sie zeigt. */
export interface Verbindung {
  quelle: Datenquelle;
  name: string;
  zustand: VerbindungsZustand;
  /** Nur bei `kaputt` gesetzt. */
  meldung: string | null;
  seit: string | null;
  /**
   * Nur bei Garmin: wann der hinterlegte Key abläuft (ISO). Die Startseite erinnert
   * daran ab `ABLAUF_HINWEIS_TAGE` vorher (ADR-0004); sonst `null`.
   */
  ablauf: string | null;
  /**
   * Nur bei Garmin: Im KV liegt noch ein Login von **vor dem Umstieg** auf den Personal
   * API Key (Issue #82). Die Verbindung ist dann `fehlt` wie bei jemandem, der nie
   * verbunden hat — aber die Einstellungen erklären ihm, warum er neu verbinden muss.
   */
  vorUmstieg: boolean;
}

/**
 * Was im Fehler-Marker steht — die eine Stelle, an der diese Sätze stehen.
 *
 * Sie werden von drei Beobachtern geschrieben (MCP-Tools, nächtlicher Cron, das
 * Einrichten selbst) und an einer Stelle gelesen: in den Einstellungen des Athleten.
 * Getrennte Fassungen je Beobachter würden auseinanderdriften, obwohl sie in denselben
 * KV-Eintrag schreiben — und der Athlet bekäme je nachdem, wer zuletzt gescheitert
 * ist, eine andere Auskunft über dieselbe Verbindung.
 *
 * Bewusst ohne technische Ursache: „HTTP 401" beantwortet nicht die
 * Frage, was er jetzt tun soll. Die rohe Meldung gehört ins Log, nicht hierher.
 */
export const FEHLER_MELDUNG: Record<Datenquelle, string> = {
  finalsurge:
    "Der letzte Abruf bei Final Surge ist gescheitert. Vermutlich stimmen die " +
    "Zugangsdaten nicht mehr — bitte verbinde Final Surge neu.",
  garmin:
    "Der letzte Abruf bei Garmin ist gescheitert. Wir versuchen es beim nächsten " +
    "Abruf von selbst wieder — hält das an, hinterlege deinen Personal API Key neu.",
};

/** Der Satz für einen Key, dessen von uns gerechnetes Ablaufdatum vorbei ist. */
export function garminKeyAbgelaufen(ablauf: string): string {
  return (
    `Dein Personal API Key für Garmin ist ${keyAbgelaufenAm(ablauf)}. ` +
    "Bitte lege in Garmin Connect einen neuen an und hinterlege ihn hier."
  );
}

/** Der KV-Eintrag, dessen Vorhandensein „verbunden" bedeutet. */
export function verbindungsKey(userId: string, quelle: Datenquelle): string {
  return `user:${userId}:${quelle}`;
}

/** Der KV-Eintrag des Fehler-Markers. */
export function fehlerKey(userId: string, quelle: Datenquelle): string {
  return `user:${userId}:${quelle}:fehler`;
}

/**
 * Der Zustand aller Verbindungen — **rein**, über einen gegebenen Satz vorhandener
 * KV-Schlüssel und die gelesenen Marker.
 *
 * Der Vergleich ist exakt und nicht per Präfix: Neben `user:<id>:finalsurge` liegen
 * `user:<id>:finalsurge:session` und `user:<id>:garmin:erstbefuellung`, und ein
 * Präfix-Vergleich hielte einen abgelaufenen Session-Cache für eine Verbindung.
 *
 * Ein Marker ohne Eintrag wird ignoriert: Was nicht eingerichtet ist, ist `fehlt` und
 * nicht `kaputt` — der Athlet soll einrichten, nicht reparieren.
 */
export function verbindungsZustand(
  userId: string,
  vorhandeneKeys: Iterable<string>,
  marker: Partial<Record<Datenquelle, FehlerMarker | null>> = {},
  garmin: { ablauf: string | null; vorUmstieg?: boolean; jetzt?: Date } = { ablauf: null },
): Verbindung[] {
  const keys = new Set(vorhandeneKeys);
  const jetzt = garmin.jetzt ?? new Date();

  return DATENQUELLEN.map((quelle) => {
    const eingerichtet = keys.has(verbindungsKey(userId, quelle));
    const ablauf = eingerichtet && quelle === "garmin" ? garmin.ablauf : null;

    // Ein abgelaufener Key ist kaputt, ohne dass ein Aufruf scheitern musste: Wir
    // kennen das Datum selbst. Er schlägt einen älteren Marker, weil seine Aufgabe
    // die genauere ist — und weil nach Ablauf gar kein Aufruf mehr rausgeht, der den
    // Marker je wieder löschen könnte.
    const fehler: FehlerMarker | null = !eingerichtet
      ? null
      : ablauf && istAbgelaufen(ablauf, jetzt)
        ? { meldung: garminKeyAbgelaufen(ablauf), seit: ablauf }
        : (marker[quelle] ?? null);

    return {
      quelle,
      name: DATENQUELLE_NAMEN[quelle],
      zustand: !eingerichtet ? "fehlt" : fehler ? "kaputt" : "verbunden",
      meldung: fehler?.meldung ?? null,
      seit: fehler?.seit ?? null,
      ablauf,
      vorUmstieg: quelle === "garmin" && !eingerichtet && (garmin.vorUmstieg ?? false),
    };
  });
}

/** Ein einzelner Fehler-Marker aus dem KV; unlesbares gilt als keiner. */
async function leseMarker(
  kv: KVNamespace,
  userId: string,
  quelle: Datenquelle,
): Promise<FehlerMarker | null> {
  const roh = await kv.get(fehlerKey(userId, quelle));
  if (!roh) return null;
  try {
    return JSON.parse(roh) as FehlerMarker;
  } catch {
    return null;
  }
}

/**
 * Der Zustand aller Verbindungen eines Athleten, aus dem KV gelesen.
 *
 * **Gezielte `get`s und kein `list`-Scan.** Der Scan war der Grund, warum eine gerade
 * hergestellte Verbindung in der Oberfläche erst nach einem Neuladen als verbunden
 * dastand: Der Index hinter `kv.list` ist *eventually consistent* und hinkt einem
 * frischen `put` deutlich länger hinterher als ein `get` auf denselben Schlüssel. Die
 * Oberfläche fragt aber genau in der Sekunde nach, in der der Athlet verbunden hat.
 *
 * Nebenbei billiger: zwei `get` gegen einen Scan über alle Schlüssel des Athleten —
 * und es sind ohnehin nur die zwei Schlüssel, die `verbindungsZustand` exakt vergleicht.
 */
export async function leseVerbindungen(
  kv: KVNamespace,
  userId: string,
): Promise<Verbindung[]> {
  const keys: string[] = [];
  const marker: Partial<Record<Datenquelle, FehlerMarker | null>> = {};
  for (const quelle of DATENQUELLEN) {
    if (await istVerbunden(kv, userId, quelle)) {
      keys.push(verbindungsKey(userId, quelle));
    }
    marker[quelle] = await leseMarker(kv, userId, quelle);
  }
  const garmin = await leseGarminEintrag(kv, userId);
  return verbindungsZustand(userId, keys, marker, {
    ablauf: garmin.zugang?.ablauf ?? null,
    vorUmstieg: garmin.vorUmstieg,
  });
}

/**
 * Ist diese Datenquelle eingerichtet? Ein einzelner `get` statt eines Listen-Scans —
 * die Frage steht vor **jedem** Tool-Aufruf, und ein Scan über alle Schlüssel des
 * Athleten wäre dafür zu teuer.
 *
 * Bewusst blind gegen den Fehler-Marker: Eine kaputte Verbindung wird trotzdem
 * benutzt. Ob sie noch trägt, weiß man erst beim Aufruf — und ein Marker von gestern
 * darf einen heute geglückten Abruf nicht verhindern.
 */
export async function istVerbunden(
  kv: KVNamespace,
  userId: string,
  quelle: Datenquelle,
): Promise<boolean> {
  // Bei Garmin zählt nur ein Eintrag **mit Key**: Ein DI-Bündel aus der Zeit vor dem
  // Umstieg auf die Personal API liegt noch im KV, trägt aber nichts mehr (ADR-0004,
  // harter Schnitt ohne Migration). Ein abgelaufener Key bleibt dagegen verbunden —
  // er ist eingerichtet, nur kaputt, und so meldet ihn `verbindungsZustand` auch.
  if (quelle === "garmin") return (await leseGarminZugang(kv, userId)) !== null;
  return (await kv.get(verbindungsKey(userId, quelle))) !== null;
}

/** Setzt den Fehler-Marker einer Datenquelle. */
export async function meldeFehler(
  kv: KVNamespace,
  userId: string,
  quelle: Datenquelle,
  meldung: string,
): Promise<void> {
  const marker: FehlerMarker = { meldung, seit: new Date().toISOString() };
  await kv.put(fehlerKey(userId, quelle), JSON.stringify(marker));
}

/**
 * Löscht den Fehler-Marker einer Datenquelle — **nur, wenn einer da ist** (Issue #81).
 *
 * Der Normalfall ist eine gesunde Verbindung ohne Marker, und Claude ruft Körperdaten-
 * und Aktivitäten-Tools oft parallel. Ein bedingungsloses `delete` schriebe dann
 * mehrmals in derselben Sekunde auf denselben Schlüssel, und KV antwortet darauf mit
 * 429. Ein `get` ist dagegen billig und kollidiert mit nichts.
 */
export async function meldeErfolg(
  kv: KVNamespace,
  userId: string,
  quelle: Datenquelle,
): Promise<void> {
  const key = fehlerKey(userId, quelle);
  if ((await kv.get(key)) === null) return;
  await kv.delete(key);
}

/**
 * Führt einen echten Aufruf gegen eine Datenquelle aus und **beobachtet** dabei ihren
 * Zustand: geglückt löscht den Marker, gescheitert setzt ihn.
 *
 * Der Fehler fliegt danach weiter. Das Beobachten ist eine Nebenwirkung und keine
 * Fehlerbehandlung — wer aufgerufen hat, soll weiterhin merken, dass nichts kam.
 *
 * In den Marker geht `FEHLER_MELDUNG`, nie die rohe Fehlermeldung: Die enthält
 * KV-Schlüssel, URLs und HTTP-Rohtexte, und der Marker wird angezeigt.
 */
export async function beobachte<T>(
  kv: KVNamespace,
  userId: string,
  quelle: Datenquelle,
  aufruf: () => Promise<T>,
): Promise<T> {
  try {
    const ergebnis = await aufruf();
    await meldeErfolg(kv, userId, quelle);
    return ergebnis;
  } catch (err) {
    await meldeFehler(kv, userId, quelle, FEHLER_MELDUNG[quelle]);
    throw err;
  }
}

/** Die Zugangsdaten, mit denen sich der Worker bei Final Surge anmeldet. */
export interface FinalSurgeZugang {
  email: string;
  password: string;
}

/**
 * Legt die Final-Surge-Zugangsdaten ab (Issue #35: vorerst im Klartext — bewusst
 * aufgeschoben, nicht übersehen) und wirft den gecachten Session-Token weg.
 *
 * Das Wegwerfen ist der Punkt beim *Neu verbinden*: Der Session-Cache hält sechs
 * Stunden, und ohne dieses Löschen liefe der Athlet nach einer Passwortänderung
 * genauso lange weiter in dieselbe kaputte Session — er hätte alles richtig gemacht
 * und trotzdem keine Wirkung gesehen.
 */
export async function speichereFinalSurge(
  kv: KVNamespace,
  userId: string,
  zugang: FinalSurgeZugang,
): Promise<void> {
  await kv.put(
    verbindungsKey(userId, "finalsurge"),
    JSON.stringify({ email: zugang.email, password: zugang.password }),
  );
  await kv.delete(`${verbindungsKey(userId, "finalsurge")}:session`);
  await meldeErfolg(kv, userId, "finalsurge");
}

/**
 * Legt den Garmin-Zugang ab, nachdem der Key beim Hinterlegen einmal gegen ein Token
 * getauscht wurde — das getauschte Token gleich mit, damit der erste Abruf danach
 * (die Erstbefüllung) nicht noch einmal tauscht.
 *
 * Nebenbei verschwindet `user:<id>:garmin:profile`: Den `display_name` brauchte nur
 * der Schlaf-Endpunkt der inoffiziellen API im Pfad. Die Personal API kennt den
 * Athleten am Token.
 */
export async function speichereGarmin(
  kv: KVNamespace,
  userId: string,
  zugang: GarminZugang,
): Promise<void> {
  await schreibeGarminZugang(kv, userId, zugang);
  await kv.delete(`${verbindungsKey(userId, "garmin")}:profile`);
  await meldeErfolg(kv, userId, "garmin");
}
