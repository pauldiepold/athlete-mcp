/**
 * Backfill-CLI (Issue #20, umgebaut mit ADR-0004): füllt Kalenderlücken im
 * Körperdaten-Archiv eines oder mehrerer Athleten über dieselbe Live-Kette, die auch
 * Cron, Erstbefüllung und Read-through nutzen.
 *
 *   pnpm backfill:koerperdaten -- --user <name>[,<name>…] --start YYYY-MM-DD
 *                                 --end YYYY-MM-DD [--delay <ms>] [--yes]
 *
 * Wozu: Der Cron schaut nur 14 Tage zurück (ADR-0003), die Erstbefüllung ein Jahr, und
 * der Read-through füllt nur, wonach jemand fragt. Was davor liegt oder länger
 * gescheitert ist, schließt ein bewusster Lauf von Hand.
 *
 * Geschrieben werden **nur Tage ohne Archivzeile**. Bis ADR-0004 konnte dieses CLI
 * auch vorhandene Zeilen neu erzeugen (der Umbau der Readiness auf Listen, ADR-0002).
 * Das ist bewusst entfallen: Die Personal API liefert weder Readiness noch
 * Hauttemperatur, eine neu erzeugte Altzeile verlöre beides. Der Altbestand bleibt,
 * wie er ist.
 *
 * Geholt wird in Stücken von höchstens 31 Tagen (die Grenze der Schlaf-Summaries),
 * vier Abrufe je Stück, sequentiell mit Pause — Garmin veröffentlicht keine
 * Rate-Limits. **Heute wird nie geschrieben**: über den laufenden Tag legt Garmin
 * noch nach, ein eingefrorener Zwischenstand wäre schlechter als die Lücke.
 *
 * Braucht einen gültigen Personal API Key des Athleten im KV — derselbe, den er unter
 * `/einstellungen` hinterlegt hat.
 */

import * as readline from "node:readline";

import type { KVNamespace } from "@cloudflare/workers-types";

import { KoerperdatenArchive } from "../src/garmin/koerperdatenArchive.js";
import {
  buildGarminClient,
  fetchKoerperdatenLive,
  zeitraumStuecke,
} from "../src/garmin/koerperdatenLive.js";
import { remoteD1, remoteKv } from "./remoteBindings.js";

/** Pause zwischen zwei Stücken (je vier Abrufe). */
const DEFAULT_DELAY_MS = 2000;

interface Args {
  users: string[];
  start: string;
  end: string;
  delay: number;
  yes: boolean;
}

function die(msg: string): never {
  process.stderr.write(`Fehler: ${msg}\n`);
  process.exit(1);
}

function log(msg: string): void {
  process.stderr.write(`${msg}\n`);
}

function parseArgs(argv: string[]): Args {
  let user: string | undefined;
  let start: string | undefined;
  let end: string | undefined;
  let delay = DEFAULT_DELAY_MS;
  let yes = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--user") user = argv[++i];
    else if (argv[i] === "--start") start = argv[++i];
    else if (argv[i] === "--end") end = argv[++i];
    else if (argv[i] === "--delay") delay = Number(argv[++i]);
    else if (argv[i] === "--yes") yes = true;
    else die(`Unbekanntes Argument: ${argv[i]}`);
  }
  if (!user) die("--user <name>[,<name>…] ist erforderlich");
  const users = user.split(",").map((u) => u.trim());
  if (users.some((u) => u === "")) die(`--user enthält einen leeren Namen: ${user}`);
  // Pflichtgrenzen: ein offener Bereich wären Jahre an Abrufen.
  if (!start || !end) die("--start und --end sind erforderlich");
  for (const [name, wert] of [
    ["--start", start],
    ["--end", end],
  ] as const) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(wert)) die(`${name} ist kein YYYY-MM-DD: ${wert}`);
  }
  if (start > end) die(`--start liegt nach --end: ${start} > ${end}`);
  if (!Number.isFinite(delay) || delay < 0) die(`--delay ist keine Dauer in ms: ${delay}`);
  return { users, start, end, delay, yes };
}

const schlafe = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Heutiges Datum in der Zeitzone der Athleten (en-CA liefert ISO-Reihenfolge). */
function heuteInBerlin(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(
    new Date(),
  );
}

/** Alle Tage in [start, end] (inklusive) als YYYY-MM-DD, aufsteigend. */
function kalendertage(start: string, end: string): string[] {
  const tage: string[] = [];
  for (let d = start; d <= end; ) {
    tage.push(d);
    const next = new Date(`${d}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    d = next.toISOString().slice(0, 10);
  }
  return tage;
}

/** Ja/Nein-Rückfrage; alles außer j/ja gilt als Abbruch. */
function bestaetige(frage: string): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) =>
    rl.question(frage, (antwort) => {
      rl.close();
      resolve(/^(j|ja)$/i.test(antwort.trim()));
    }),
  );
}

/** Ein Athlet, ein Durchgang. Liefert die Zahl der gescheiterten Tage zurück. */
async function backfillNutzer(
  user: string,
  args: Args,
  kv: KVNamespace,
  archive: KoerperdatenArchive,
): Promise<number> {
  const { start, end, delay } = args;
  const heute = heuteInBerlin();

  log("");
  log(`== Backfill Körperdaten: ${user} ==`);
  const zeilen = await archive.readRange(user, start, end);
  const vorhanden = new Set(zeilen.map((z) => z.date));
  const offen = kalendertage(start, end).filter((d) => d < heute && !vorhanden.has(d));
  const stuecke = zeitraumStuecke(offen);
  log(
    `   ${zeilen.length} Zeilen im Bereich [${start}, ${end}], ${offen.length} Tage offen ` +
      `in ${stuecke.length} Stück${stuecke.length === 1 ? "" : "en"} (~${stuecke.length * 4} Abrufe).`,
  );
  if (offen.length === 0) {
    log(">> Nichts zu tun.");
    return 0;
  }

  // Wirft ohne gültigen Key — dann gibt es für diesen Athleten nichts zu tun.
  const client = await buildGarminClient(kv, user);

  if (
    !args.yes &&
    !(await bestaetige(`Backfill für ${user}: ${offen.length} Tage holen? [j/N] `))
  ) {
    log(">> Abgebrochen, nichts geschrieben.");
    return 0;
  }

  const fehler: { tage: string; grund: string }[] = [];
  let geschrieben = 0;
  let gescheitert = 0;

  for (const [i, stueck] of stuecke.entries()) {
    const fortschritt = `[${i + 1}/${stuecke.length}] ${user} ${stueck.start}–${stueck.end}`;
    try {
      const daten = new Map(
        (await fetchKoerperdatenLive(client, stueck.start, stueck.end)).map((d) => [d.date, d]),
      );
      // Nur die offenen Tage schreiben — ein mitgeholter, archivierter Tag bleibt.
      for (const date of stueck.tage) {
        await archive.upsert(user, date, daten.get(date)!);
        geschrieben++;
      }
      log(`${fortschritt}  ${stueck.tage.length} Tage geschrieben`);
    } catch (err) {
      const grund = (err as Error).message;
      gescheitert += stueck.tage.length;
      fehler.push({ tage: `${stueck.start}–${stueck.end}`, grund });
      log(`${fortschritt}  FEHLER: ${grund}`);
    }
    if (i < stuecke.length - 1) await schlafe(delay);
  }

  log("");
  log(`== Zusammenfassung ${user} ==`);
  log(`   geschrieben: ${geschrieben}`);
  log(`   fehlgeschlagen: ${gescheitert}`);
  for (const { tage, grund } of fehler) log(`     ${tage}  ${grund}`);
  if (fehler.length) {
    log("   Ein erneuter Lauf holt genau diese Tage nach (Geschriebene werden übersprungen).");
  }
  const danach = await archive.readRange(user, start, end);
  const tage = kalendertage(start, end).filter((d) => d < heute).length;
  log(`   Verifikation: ${tage - danach.filter((z) => z.date < heute).length} von ${tage} Kalendertagen fehlen noch`);
  return gescheitert;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const kv = remoteKv();
  const archive = new KoerperdatenArchive(remoteD1());

  // Athleten nacheinander, nie parallel — auch über Konten hinweg defensiv.
  const fehlerProNutzer = new Map<string, number>();
  for (const user of args.users) {
    fehlerProNutzer.set(user, await backfillNutzer(user, args, kv, archive));
  }

  if (args.users.length > 1) {
    log("");
    log("== Gesamt ==");
    for (const [user, fehler] of fehlerProNutzer) {
      log(`   ${user}: ${fehler === 0 ? "ohne Fehler" : `${fehler} Tage fehlgeschlagen`}`);
    }
  }
}

main().catch((err) => die((err as Error).message));
