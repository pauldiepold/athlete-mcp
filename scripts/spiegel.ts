/**
 * Die reine Logik des Spiegels prod→staging (Issue #82): welche Tabellen und welche
 * KV-Einträge wandern, welches SQL dabei entsteht, und die Sperre, die jeden
 * Schreibaufruf gegen die Produktion abweist. Ohne I/O, damit es testbar ist — den
 * wrangler-Aufruf drumherum macht `spiegel-prod-nach-staging.ts`.
 *
 * Wozu: Auf `staging.training.pauldiepold.de` lässt sich nur mit echten Daten prüfen, wie
 * sich ein Athlet mit Archiv, Trainingsbuch und Garmin-Zugang anfühlt. Staging hat eigene
 * D1 und eigenes KV (GLOSSARY-MAP, „Zwei Umgebungen, getrennte Daten") und bleibt
 * sonst leer.
 */

import { DATENQUELLEN, verbindungsKey } from "../shared/verbindungen";

/** Woher gelesen wird — fest, kein Flag. */
export const QUELLE = {
  env: "production",
  d1: "athlete-mcp-koerperdaten",
} as const;

/** Wohin geschrieben wird — fest, kein Flag. */
export const ZIEL = {
  env: "staging",
  d1: "athlete-staging",
} as const;

/**
 * Was nie in einem Schreibaufruf stehen darf: die Umgebung der Produktion, ihre D1 und
 * ihre beiden KV-Namespaces (aus `wrangler.jsonc`). Wer hier einen Schreibweg nach
 * prod einbaut, scheitert an `pruefeZielStaging`, nicht erst an der Aufmerksamkeit.
 */
const PROD_MERKMALE = [
  "production",
  QUELLE.d1,
  "b5f5aa9024b141608a93ef7388aed64d",
  "1e54d9ed3d5f42268ab3af11ec3975ff",
];

/**
 * Wirft, sobald ein Schreibaufruf nicht eindeutig Staging trifft. Jeder schreibende
 * wrangler-Aufruf des Skripts läuft hier durch: Er muss genau einmal `--env staging`
 * nennen und darf kein Merkmal der Produktion tragen.
 */
export function pruefeZielStaging(argv: readonly string[]): void {
  const umgebungen = argv.flatMap((arg, i) => (/^(--env|-e)(=|$)/.test(arg) ? [`${arg} ${argv[i + 1] ?? ""}`] : []));
  if (umgebungen.length !== 1 || umgebungen[0] !== `--env ${ZIEL.env}`) {
    throw new Error(`Schreibaufruf ohne eindeutiges --env ${ZIEL.env} verweigert: ${argv.join(" ")}`);
  }
  if (argv.some((arg) => PROD_MERKMALE.some((m) => arg.includes(m)))) {
    throw new Error(`Schreibaufruf gegen die Produktion verweigert: ${argv.join(" ")}`);
  }
}

/** Eine gespiegelte Tabelle: Name, Spalten in fester Reihenfolge, Pflicht oder nicht. */
export interface SpiegelTabelle {
  name: string;
  spalten: readonly string[];
  /** Optional heißt: nur, wenn es die Tabelle auf prod gibt (Migration 0003). */
  optional: boolean;
  /**
   * Spalten aus einer späteren Migration: gelesen nur, wenn die Quelle sie schon hat
   * (`mitSpalten`). Fehlen sie dort, bleiben sie auf Staging `NULL`.
   */
  spaeter?: readonly string[];
}

/** Die Abfrage nach den Spalten einer Tabelle, für `mitSpalten`. Nur lesend. */
export function spaltenAbfrage(tabelle: SpiegelTabelle): string {
  return `SELECT name FROM pragma_table_info('${tabelle.name}')`;
}

/**
 * Die Tabelle mit den Spalten, die die Quelle hat: die festen und die späteren, die es
 * dort schon gibt (#112: Die Rennfelder kamen mit Migration 0005, prod bekommt sie erst
 * mit dem Release).
 */
export function mitSpalten(tabelle: SpiegelTabelle, vorhanden: ReadonlySet<string>): SpiegelTabelle {
  const { spaeter = [], ...fest } = tabelle;
  return { ...fest, spalten: [...fest.spalten, ...spaeter.filter((s) => vorhanden.has(s))] };
}

/**
 * Die Tabelle so, wie die Quelle sie lesen kann: Mit späteren Spalten fragt `lies` nach
 * den Spalten der Quelle (`spaltenAbfrage`), sonst bleibt sie, wie sie ist.
 */
export function wieInDerQuelle(
  tabelle: SpiegelTabelle,
  lies: (sql: string) => readonly Record<string, unknown>[],
): SpiegelTabelle {
  if (!tabelle.spaeter?.length) return tabelle;
  return mitSpalten(tabelle, new Set(lies(spaltenAbfrage(tabelle)).map((z) => String(z.name))));
}

/**
 * Die Fachdaten eines Athleten in D1. Alle tragen `user_id`. `aktivitaet` und
 * `aktivitaet_tag` kamen mit Migration 0003, die Tabellen des Trainingsbuchs mit 0004
 * (Spec #94); sie werden nur kopiert, wenn prod sie schon hat. Die Reihenfolge ist die
 * der Fremdschlüssel: Eine Fassung zeigt auf ihren Eintrag, also kommt der Eintrag
 * zuerst und wird zuletzt gelöscht (`loeschDatei`).
 */
export const SPIEGEL_TABELLEN: readonly SpiegelTabelle[] = [
  { name: "koerperdaten", spalten: ["user_id", "date", "data"], optional: false },
  { name: "steuerungsplan", spalten: ["user_id", "content"], optional: false },
  { name: "steuerung_woche", spalten: ["user_id", "kw", "content"], optional: false },
  { name: "aktivitaet", spalten: ["user_id", "activity_id", "date", "data"], optional: true },
  { name: "aktivitaet_tag", spalten: ["user_id", "date", "abgefragt"], optional: true },
  { name: "steuerung_eintrag", spalten: ["user_id", "id", "nr", "art"], optional: true },
  {
    name: "steuerung_fassung",
    spalten: [
      "user_id", "eintrag_id", "nr", "zeitpunkt", "warum", "titel", "text", "status", "urheber", "woche",
      "datum", "aktivitaet_id", "block", "von_kw", "bis_kw", "zielrennen", "schluessel", "sperre",
    ],
    optional: true,
    spaeter: ["distanz_km", "zielzeit", "ergebnis", "aufgeraeumt", "bis", "vertreter"],
  },
  { name: "steuerung_umzug", spalten: ["user_id", "abgeschlossen"], optional: true },
];

/**
 * Das Löschen auf Staging, vor allen Einfügungen: die Zeilen dieses Athleten in jeder
 * gespiegelten Tabelle, die es auf Staging gibt, in umgekehrter Reihenfolge. Auch Tabellen,
 * die prod noch nicht hat, werden geleert: Sonst bliebe auf Staging ein Trainingsbuch stehen,
 * das zu den gespiegelten alten Grundlagen nicht passt.
 */
export function loeschDatei(userId: string, aufStaging: ReadonlySet<string>): string {
  return [...SPIEGEL_TABELLEN]
    .reverse()
    .filter((t) => aufStaging.has(t.name))
    .map((t) => `DELETE FROM ${t.name} WHERE user_id = ${sqlLiteral(userId)};\n`)
    .join("");
}

/**
 * Die KV-Einträge, die `--mit-zugaengen` mitnimmt: die beiden Zugänge, sonst nichts.
 * Der Garmin-Key gilt auf beiden Umgebungen (ein zweiter Token entwertet den ersten
 * nicht, `garminZugang.ts`). **Nie** gespiegelt werden Identitäten und Profil (Staging hat
 * eigene Anmeldungen), Connector-Marker (der Connector zeigt auf prod), Fehler-Marker
 * und Erstbefüllungs-Zustand (sie beschreiben die Umgebung, nicht den Athleten).
 */
export function kvSchluessel(userId: string): string[] {
  return DATENQUELLEN.map((quelle) => verbindungsKey(userId, quelle));
}

/** Eine `userId` ohne Überraschungen — sie landet in SQL und in KV-Schlüsseln. */
export function pruefeUserId(userId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(userId)) {
    throw new Error(`Ungültige userId: ${userId}`);
  }
  return userId;
}

/**
 * Ein Wert als SQLite-Literal. Strings in Hochkommas, darin `'` verdoppelt — mehr
 * braucht SQLite nicht, Zeilenumbrüche und Umlaute dürfen stehen bleiben.
 */
export function sqlLiteral(wert: unknown): string {
  if (wert === null || wert === undefined) return "NULL";
  if (typeof wert === "number") {
    if (!Number.isFinite(wert)) throw new Error(`Kein SQL-Literal: ${wert}`);
    return String(wert);
  }
  if (typeof wert === "string") return `'${wert.replace(/'/g, "''")}'`;
  throw new Error(`Kein SQL-Literal für ${typeof wert}`);
}

/** Die Abfrage auf prod: die Zeilen eines Athleten, Spalten in fester Reihenfolge. */
export function leseAbfrage(tabelle: SpiegelTabelle, userId: string): string {
  return `SELECT ${tabelle.spalten.join(", ")} FROM ${tabelle.name} WHERE user_id = ${sqlLiteral(userId)}`;
}

/**
 * Wie groß eine SQL-Datei höchstens wird, bevor die nächste beginnt. D1 begrenzt die
 * Länge einer einzelnen Anweisung, nicht die einer Datei; die Grenze hält die Uploads
 * trotzdem klein genug, dass ein Fehlschlag nicht alles wiederholt.
 */
export const DATEI_HOECHSTENS_BYTES = 512 * 1024;

/** D1s Grenze für die Länge **einer** SQL-Anweisung (100 KB). */
export const ANWEISUNG_HOECHSTENS_BYTES = 100 * 1000;

/**
 * Die Einfügungen für Staging, in Dateien zu höchstens `hoechstens` Bytes: eine
 * `INSERT`-Anweisung je Zeile. Gelöscht hat vorher `loeschDatei`, für alle Tabellen auf
 * einmal, damit die Fremdschlüssel beim Löschen und Einfügen halten. Ohne Zeilen
 * entsteht keine Datei.
 *
 * Eine Zeile eines anderen Athleten ist ein Fehler im Aufrufer und bricht ab, statt
 * fremde Daten nach Staging zu tragen.
 */
export function einfuegeDateien(
  tabelle: SpiegelTabelle,
  userId: string,
  zeilen: readonly Record<string, unknown>[],
  hoechstens: number = DATEI_HOECHSTENS_BYTES,
): string[] {
  const spalten = tabelle.spalten.join(", ");
  const anweisungen: string[] = [];
  for (const zeile of zeilen) {
    if (zeile.user_id !== userId) {
      throw new Error(`Zeile von ${String(zeile.user_id)} in ${tabelle.name} — erwartet ${userId}`);
    }
    const werte = tabelle.spalten.map((s) => sqlLiteral(zeile[s])).join(", ");
    const anweisung = `INSERT INTO ${tabelle.name} (${spalten}) VALUES (${werte});\n`;
    // Lieber hier mit Namen der Zeile abbrechen als mitten im Upload mit einer
    // D1-Meldung, die nicht sagt, welche es war.
    if (bytes(anweisung) > ANWEISUNG_HOECHSTENS_BYTES) {
      // Die Spalte nach `user_id` benennt die Zeile (Datum, Woche, Aktivität).
      const kennung = String(zeile[tabelle.spalten[1]!]);
      throw new Error(`${tabelle.name} ${kennung}: Zeile zu groß für eine D1-Anweisung`);
    }
    anweisungen.push(anweisung);
  }

  const dateien: string[] = [];
  let aktuell = "";
  for (const anweisung of anweisungen) {
    if (aktuell && bytes(aktuell) + bytes(anweisung) > hoechstens) {
      dateien.push(aktuell);
      aktuell = "";
    }
    aktuell += anweisung;
  }
  if (aktuell) dateien.push(aktuell);
  return dateien;
}

function bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}
