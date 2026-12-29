/**
 * Spiegel prod→staging (Issue #82): kopiert die Fachdaten **eines** Athleten aus der
 * Produktion in die Testumgebung, damit sich auf `staging.training.pauldiepold.de` mit
 * echten Daten prüfen lässt.
 *
 *   pnpm spiegel:staging [--user <userId>] [--mit-zugaengen]
 *
 * - D1: `koerperdaten`, `steuerungsplan`, `steuerung_woche` und — wenn prod sie schon
 *   hat — `aktivitaet`, `aktivitaet_tag` und die Tabellen des Trainingsbuchs
 *   (`steuerung_eintrag`, `steuerung_fassung`, `steuerung_umzug`). Auf Staging werden zuerst
 *   die Zeilen dieses Athleten in allen diesen Tabellen gelöscht, auch in denen, die
 *   prod noch nicht hat, dann eingefügt.
 * - `--mit-zugaengen`: zusätzlich `user:<id>:finalsurge` und `user:<id>:garmin` aus
 *   dem SESSION_KV. Fehlt einer auf prod, wird er auf Staging gelöscht. Werte werden nie
 *   ausgegeben.
 * - R2 wird nicht gespiegelt: Neue Aktivitäten holt Staging samt Blobs selbst, gespiegelte
 *   haben auf Staging keine Verläufe.
 *
 * Das Ziel ist **immer** Staging und lässt sich nicht umkehren: Gelesen wird mit
 * `--env production`, jeder Schreibaufruf läuft durch `pruefeZielStaging`. Was gespiegelt
 * wird und was nicht, steht in `spiegel.ts`; hier liegt nur der wrangler-Aufruf.
 *
 * Voraussetzung: `npx wrangler login`. Läuft aus dem Repo-Root.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  einfuegeDateien,
  kvSchluessel,
  loeschDatei,
  leseAbfrage,
  pruefeUserId,
  pruefeZielStaging,
  QUELLE,
  SPIEGEL_TABELLEN,
  wieInDerQuelle,
  ZIEL,
} from "./spiegel";

const WRANGLER_CONFIG = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));

function log(msg: string): void {
  process.stderr.write(`${msg}\n`);
}

function die(msg: string): never {
  log(`Fehler: ${msg}`);
  process.exit(1);
}

function wrangler(args: string[]): string {
  return execFileSync("npx", ["wrangler", ...args, "--config", WRANGLER_CONFIG], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 512 * 1024 * 1024,
  });
}

/** Lesend gegen prod — das einzige `--env production` dieses Skripts. */
function ausProd(args: string[]): string {
  return wrangler([...args, "--env", QUELLE.env]);
}

/** Schreibend gegen Staging — immer durch die Sperre. */
function nachStaging(args: string[]): string {
  const aufruf = [...args, "--env", ZIEL.env];
  pruefeZielStaging(aufruf);
  return wrangler(aufruf);
}

function d1Zeilen(stdout: string): Record<string, unknown>[] {
  const antwort = JSON.parse(stdout) as { results?: Record<string, unknown>[] }[];
  return antwort[0]?.results ?? [];
}

function tabellen(stdout: string): Set<string> {
  return new Set(d1Zeilen(stdout).map((z) => String(z.name)));
}

const TABELLEN_SQL = "SELECT name FROM sqlite_master WHERE type = 'table'";

function parseArgs(argv: string[]): { userId: string; mitZugaengen: boolean } {
  let userId = "paul";
  let mitZugaengen = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--user") userId = argv[++i] ?? die("--user braucht eine userId");
    else if (argv[i] === "--mit-zugaengen") mitZugaengen = true;
    else if (argv[i] === "--") continue;
    else die(`Unbekanntes Argument: ${argv[i]}`);
  }
  try {
    return { userId: pruefeUserId(userId), mitZugaengen };
  } catch (err) {
    die((err as Error).message);
  }
}

function spiegleD1(userId: string, arbeitsverzeichnis: string): void {
  const aufProd = tabellen(ausProd(["d1", "execute", QUELLE.d1, "--remote", "--json", "--command", TABELLEN_SQL]));
  const aufStaging = tabellen(wrangler(["d1", "execute", ZIEL.d1, "--remote", "--json", "--command", TABELLEN_SQL, "--env", ZIEL.env]));

  const zuKopieren = SPIEGEL_TABELLEN.filter((tabelle) => {
    if (!aufProd.has(tabelle.name)) {
      if (tabelle.optional) {
        log(`${tabelle.name}: gibt es auf prod noch nicht — nur auf Staging geleert`);
        return false;
      }
      die(`${tabelle.name} fehlt auf prod`);
    }
    if (!aufStaging.has(tabelle.name)) {
      die(`${tabelle.name} fehlt auf Staging — zuerst nach Staging deployen`);
    }
    return true;
  });

  const loeschen = join(arbeitsverzeichnis, "loeschen.sql");
  writeFileSync(loeschen, loeschDatei(userId, aufStaging), { mode: 0o600 });
  nachStaging(["d1", "execute", ZIEL.d1, "--remote", "-y", "--file", loeschen]);

  const ausProdLesen = (sql: string) => d1Zeilen(ausProd(["d1", "execute", QUELLE.d1, "--remote", "--json", "--command", sql]));
  for (const fest of zuKopieren) {
    const tabelle = wieInDerQuelle(fest, ausProdLesen);
    const zeilen = d1Zeilen(
      ausProd(["d1", "execute", QUELLE.d1, "--remote", "--json", "--command", leseAbfrage(tabelle, userId)]),
    );
    const dateien = einfuegeDateien(tabelle, userId, zeilen);
    dateien.forEach((sql, i) => {
      const datei = join(arbeitsverzeichnis, `${tabelle.name}-${i}.sql`);
      writeFileSync(datei, sql, { mode: 0o600 });
      nachStaging(["d1", "execute", ZIEL.d1, "--remote", "-y", "--file", datei]);
    });
    log(`${tabelle.name}: ${zeilen.length} Zeilen (${dateien.length} Datei${dateien.length === 1 ? "" : "en"})`);
  }
}

/** Ein KV-Wert von prod; `null`, wenn es ihn dort nicht gibt. */
function kvAusProd(key: string): string | null {
  try {
    return ausProd(["kv", "key", "get", key, "--binding", "SESSION_KV", "--remote", "--text"]).replace(/\n$/, "");
  } catch (err) {
    if (((err as { stderr?: string }).stderr ?? "").includes("404: Not Found")) return null;
    throw err;
  }
}

function spiegleZugaenge(userId: string, arbeitsverzeichnis: string): void {
  for (const key of kvSchluessel(userId)) {
    const wert = kvAusProd(key);
    if (wert === null) {
      nachStaging(["kv", "key", "delete", key, "--binding", "SESSION_KV", "--remote"]);
      log(`${key}: fehlt auf prod — auf Staging gelöscht`);
      continue;
    }
    // Über eine Datei statt argv: Zugangsdaten gehören in keine Prozessliste.
    const datei = join(arbeitsverzeichnis, "kv.json");
    writeFileSync(datei, JSON.stringify([{ key, value: wert }]), { mode: 0o600 });
    try {
      nachStaging(["kv", "bulk", "put", datei, "--binding", "SESSION_KV", "--remote"]);
    } finally {
      rmSync(datei, { force: true });
    }
    log(`${key}: übernommen`);
  }
}

function main(): void {
  const { userId, mitZugaengen } = parseArgs(process.argv.slice(2));
  log(`Spiegel prod → staging für ${userId}${mitZugaengen ? " (mit Zugängen)" : ""}`);

  const arbeitsverzeichnis = mkdtempSync(join(tmpdir(), "athlete-spiegel-"));
  try {
    spiegleD1(userId, arbeitsverzeichnis);
    if (mitZugaengen) spiegleZugaenge(userId, arbeitsverzeichnis);
  } finally {
    rmSync(arbeitsverzeichnis, { recursive: true, force: true });
  }
  log("Fertig. R2 wird nicht gespiegelt: Gespiegelte Aktivitäten haben auf Staging keine Verläufe.");
}

try {
  main();
} catch (err) {
  // Nur die Meldung, nie stdout/stderr eines wrangler-Aufrufs: Dort können Werte stehen.
  die((err as Error).message.split("\n")[0] ?? "unbekannter Fehler");
}
