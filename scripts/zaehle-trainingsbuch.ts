/**
 * Zählskript für die Abnahme (Issue #95, #99): gibt je Athlet nur Zahlen über sein
 * Trainingsbuch aus — Einträge je Art und Status, Sperren, mögliche Duplikate und die
 * Zeichenzahl von Verfahrensantwort und Wochenantwort.
 *
 *   pnpm zaehle:dev [--user <userId>] [--kw <YYYY-Www>]
 *   pnpm zaehle:prod [--user <userId>] [--kw <YYYY-Www>]
 *
 * Ohne `--user` zählt es jeden Athleten, der Grundlagen hat (alt oder neu). Es liest
 * nur: Jeder wrangler-Aufruf ist ein `SELECT`. Die Zeilen landen in einer SQLite im
 * Speicher mit allen Migrationen; gemessen wird mit denselben Funktionen, die der
 * MCP-Server benutzt (`Trainingsbuch.verfahrensAnhang`, `leseWoche`, `wocheAlsMarkdown`).
 *
 * Abweichungen von der echten Antwort, damit das Skript nichts Externes aufruft: Das
 * Ist kommt nur aus dem Archiv (kein Garmin-Abruf für heute und gestern), der Coach-Plan
 * fehlt (Final Surge wird nicht gefragt), der Vorspann zum Garmin-Key fehlt. Die Zahlen
 * liegen also eher etwas unter der echten Antwort.
 *
 * Voraussetzung: `npx wrangler login`. Läuft aus dem Repo-Root.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import { AktivitaetArchive } from "../src/garmin/aktivitaetArchive.js";
import { isoWoche } from "../src/garmin/isoWoche.js";
import { KoerperdatenArchive } from "../src/garmin/koerperdatenArchive.js";
import { SteuerungStore } from "../src/steuerung/steuerungStore.js";
import { Trainingsbuch } from "../src/steuerung/trainingsbuch.js";
import { TrainingsbuchStore } from "../src/steuerung/trainingsbuchStore.js";
import { leseWoche, wocheAlsMarkdown, type WochenQuellen } from "../src/steuerung/woche.js";
import { datumInBerlin } from "../src/zeitzone.js";
import { d1Sqlite } from "../web/test/d1Sqlite.js";
import { leseAbfrage, pruefeUserId, QUELLE, SPIEGEL_TABELLEN, sqlLiteral, ZIEL } from "./spiegel.js";
import { alsText, type Messung, vollsteWoche, zaehle } from "./zaehlung.js";

const WRANGLER_CONFIG = fileURLToPath(new URL("../web/wrangler.jsonc", import.meta.url));
const verfahren = (datei: string) =>
  readFileSync(fileURLToPath(new URL(`../src/steuerung/verfahren/${datei}`, import.meta.url)), "utf8");

function log(msg: string): void {
  process.stderr.write(`${msg}\n`);
}

function die(msg: string): never {
  log(`Fehler: ${msg}`);
  process.exit(1);
}

interface Argumente {
  prod: boolean;
  userId: string | null;
  kw: string | null;
}

function parseArgs(argv: string[]): Argumente {
  const args: Argumente = { prod: false, userId: null, kw: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--prod") args.prod = true;
    else if (argv[i] === "--user") args.userId = argv[++i] ?? die("--user braucht eine userId");
    else if (argv[i] === "--kw") args.kw = argv[++i] ?? die("--kw braucht eine Woche (YYYY-Www)");
    else if (argv[i] === "--") continue;
    else die(`Unbekanntes Argument: ${argv[i]}`);
  }
  if (args.userId !== null) {
    try {
      pruefeUserId(args.userId);
    } catch (err) {
      die((err as Error).message);
    }
  }
  if (args.kw !== null && !/^\d{4}-W\d{2}$/.test(args.kw)) die(`Keine Woche: ${args.kw}`);
  return args;
}

/** Eine Abfrage gegen die gewählte Umgebung. Nur `SELECT`: Das Skript schreibt nie. */
function abfrage(prod: boolean, sql: string): Record<string, unknown>[] {
  if (!/^\s*SELECT\b/i.test(sql)) throw new Error(`Nur lesende Abfragen: ${sql.slice(0, 40)}`);
  const d1 = prod ? QUELLE.d1 : ZIEL.d1;
  const args = ["wrangler", "d1", "execute", d1, "--remote", "--json", "--command", sql, "--config", WRANGLER_CONFIG];
  if (prod) args.push("--env", QUELLE.env);
  const stdout = execFileSync("npx", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 512 * 1024 * 1024,
  });
  const antwort = JSON.parse(stdout) as { results?: Record<string, unknown>[] }[];
  return antwort[0]?.results ?? [];
}

function athleten(prod: boolean, tabellen: Set<string>): string[] {
  const quellen = ["steuerungsplan", "steuerung_eintrag"].filter((t) => tabellen.has(t));
  const sql = quellen.map((t) => `SELECT DISTINCT user_id FROM ${t}`).join(" UNION ");
  return abfrage(prod, `${sql} ORDER BY user_id`).map((z) => String(z.user_id));
}

/** Kopiert die Zeilen eines Athleten in die lokale Datenbank. */
async function lade(prod: boolean, db: D1Database, userId: string, tabellen: Set<string>): Promise<void> {
  for (const tabelle of SPIEGEL_TABELLEN) {
    if (!tabellen.has(tabelle.name)) continue;
    const zeilen = abfrage(prod, leseAbfrage(tabelle, userId));
    for (const zeile of zeilen) {
      const werte = tabelle.spalten.map((s) => sqlLiteral(zeile[s])).join(", ");
      await db.exec(`INSERT INTO ${tabelle.name} (${tabelle.spalten.join(", ")}) VALUES (${werte})`);
    }
  }
}

/** Ist nur aus dem Archiv, kein Coach-Plan — siehe Kopf der Datei. */
function archivQuellen(db: D1Database, userId: string): WochenQuellen {
  const kein = null as unknown as R2Bucket;
  return {
    ist: async (von, bis) => ({
      aktivitaeten: await new AktivitaetArchive(db, kein).readRange(userId, von, bis),
      koerperdaten: await new KoerperdatenArchive(db).readRange(userId, von, bis),
      hinweise: [],
    }),
    coachPlan: async () => ({ lage: "nicht-verbunden", satz: "Kein Coach-Plan: Das Zählskript fragt Final Surge nicht." }),
  };
}

export async function miss(db: D1Database, userId: string, kwArg: string | null): Promise<string> {
  const buch = new Trainingsbuch(db, userId);
  const eintraege = await new TrainingsbuchStore(db).eintraege(userId);
  const umzug = (await buch.imUmzug())
    ? "läuft"
    : (await new SteuerungStore(db).getPlan(userId)).trim() ? "abgeschlossen" : "nicht nötig";

  const anhang = (await buch.verfahrensAnhang(verfahren("umzug.md"))) ?? "";
  const buchregeln = verfahren("trainingsbuch.md");
  const messungen: Messung[] = [
    { was: "Verfahrensantwort Woche", zeichen: verfahren("wochensteuerung.md").length + buchregeln.length + anhang.length },
    { was: "Verfahrensantwort Saison", zeichen: verfahren("makroperiodisierung.md").length + buchregeln.length + anhang.length },
    { was: "davon Anhang", zeichen: anhang.length },
  ];

  const wochen = new Set([kwArg ?? isoWoche(datumInBerlin(new Date()))]);
  const vollste = vollsteWoche(eintraege);
  if (vollste && !kwArg) wochen.add(vollste);
  const quellen = archivQuellen(db, userId);
  for (const kw of wochen) {
    const schlicht = wocheAlsMarkdown(await leseWoche(db, userId, kw, { quellen }));
    const voll = wocheAlsMarkdown(await leseWoche(db, userId, kw, { quellen, fassungen: true }), { runden: true });
    const welche = kw === vollste && !kwArg ? `${kw}, vollste` : kw;
    messungen.push({ was: `Woche ${welche}`, zeichen: schlicht.length });
    messungen.push({ was: `Woche ${welche} mit Runden und Fassungen`, zeichen: voll.length });
  }

  return alsText(userId, zaehle(eintraege), messungen, umzug);
}

async function main(): Promise<void> {
  const { prod, userId, kw } = parseArgs(process.argv.slice(2));
  log(`Zählung auf ${prod ? "prod" : "dev"} (nur lesend)`);
  const tabellen = new Set(
    abfrage(prod, "SELECT name FROM sqlite_master WHERE type = 'table'").map((z) => String(z.name)),
  );
  const ids = userId ? [userId] : athleten(prod, tabellen);
  const ausgaben: string[] = [];
  for (const id of ids) {
    const db = d1Sqlite();
    await lade(prod, db, id, tabellen);
    ausgaben.push(await miss(db, id, kw));
  }
  process.stdout.write(`${ausgaben.join("\n\n")}\n`);
}

// Nur als Skript gestartet zählen, nicht beim Import (Rauchtest von `miss`).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    // Nur die Meldung, nie stdout/stderr eines wrangler-Aufrufs.
    die((err as Error).message.split("\n")[0] ?? "unbekannter Fehler");
  });
}
