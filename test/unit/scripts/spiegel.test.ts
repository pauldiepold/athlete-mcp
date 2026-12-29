import { describe, expect, it } from "vitest";

import {
  einfuegeDateien,
  kvSchluessel,
  leseAbfrage,
  loeschDatei,
  mitSpalten,
  pruefeZielStaging,
  sqlLiteral,
  SPIEGEL_TABELLEN,
} from "~~/scripts/spiegel";

/**
 * Die reine Logik des Spiegels prod→staging (Issue #82). Gegen Cloudflare läuft hier
 * nichts: geprüft wird, welches SQL entsteht, welche KV-Einträge wandern und dass
 * kein Schreibaufruf je die Produktion trifft.
 */

describe("sqlLiteral", () => {
  it("verdoppelt Hochkommas und lässt alles andere stehen", () => {
    expect(sqlLiteral("Paul's \"Lauf\"\nZeile 2 – äöü")).toBe(
      "'Paul''s \"Lauf\"\nZeile 2 – äöü'",
    );
  });

  it("schreibt null als NULL und Zahlen ohne Anführungszeichen", () => {
    expect(sqlLiteral(null)).toBe("NULL");
    expect(sqlLiteral(21123456789)).toBe("21123456789");
  });

  it("verweigert, was kein sauberes Literal ergibt", () => {
    expect(() => sqlLiteral(Number.NaN)).toThrow();
    expect(() => sqlLiteral({ a: 1 })).toThrow();
  });
});

describe("mitSpalten", () => {
  const fassung = SPIEGEL_TABELLEN.find((t) => t.name === "steuerung_fassung")!;

  it("liest die Rennfelder aus Migration 0005 nur, wenn die Quelle sie schon hat", () => {
    const ohne = mitSpalten(fassung, new Set(fassung.spalten));
    const mit = mitSpalten(fassung, new Set([...fassung.spalten, "distanz_km", "zielzeit", "ergebnis"]));

    expect(leseAbfrage(ohne, "paul")).not.toContain("distanz_km");
    expect(leseAbfrage(mit, "paul")).toContain("sperre, distanz_km, zielzeit, ergebnis FROM");
  });
});

describe("leseAbfrage", () => {
  it("liest genau die Spalten der Tabelle für einen Athleten", () => {
    const koerperdaten = SPIEGEL_TABELLEN.find((t) => t.name === "koerperdaten")!;

    expect(leseAbfrage(koerperdaten, "paul")).toBe(
      "SELECT user_id, date, data FROM koerperdaten WHERE user_id = 'paul'",
    );
  });
});

describe("einfuegeDateien", () => {
  const woche = SPIEGEL_TABELLEN.find((t) => t.name === "steuerung_woche")!;

  it("fügt die Zeilen dieses Athleten ein — mit Escaping", () => {
    const [datei, ...rest] = einfuegeDateien(woche, "paul", [
      { user_id: "paul", kw: "2026-W48", content: "# Woche\nIt's ok" },
    ]);

    expect(rest).toEqual([]);
    expect(datei).toBe(
      "INSERT INTO steuerung_woche (user_id, kw, content) VALUES ('paul', '2026-W48', '# Woche\nIt''s ok');\n",
    );
  });

  it("ergibt keine Datei, wenn prod für diesen Athleten nichts hat", () => {
    expect(einfuegeDateien(woche, "paul", [])).toEqual([]);
  });

  it("teilt größere Mengen auf mehrere Dateien", () => {
    const zeilen = Array.from({ length: 5 }, (_, i) => ({
      user_id: "paul",
      kw: `2026-W0${i}`,
      content: "x".repeat(40),
    }));

    const dateien = einfuegeDateien(woche, "paul", zeilen, 250);

    expect(dateien.length).toBeGreaterThan(1);
    expect(dateien.join("")).not.toContain("DELETE");
    expect(dateien.join("").match(/INSERT/g)).toHaveLength(5);
  });

  it("schreibt eine Fassung mit allen Spalten, Zahlen ohne Anführungszeichen", () => {
    const fassung = SPIEGEL_TABELLEN.find((t) => t.name === "steuerung_fassung")!;

    const [datei] = einfuegeDateien(fassung, "paul", [{
      user_id: "paul", eintrag_id: "e1", nr: 1, zeitpunkt: "2026-12-10T10:00:00Z", warum: null, titel: "Form",
      text: null, status: "aktiv", urheber: "claude", woche: null, datum: null, aktivitaet_id: null, block: null,
      von_kw: null, bis_kw: null, zielrennen: null, schluessel: 0, sperre: 0,
    }]);

    expect(datei).toContain("VALUES ('paul', 'e1', 1, '2026-12-10T10:00:00Z', NULL, 'Form', NULL, 'aktiv', 'claude'");
    expect(datei).toMatch(/, 0, 0\);\n$/);
  });

  it("bricht ab, wenn eine einzelne Zeile über D1s Grenze je Anweisung käme", () => {
    // Das Aufteilen in Dateien hilft dort nicht: Eine Anweisung lässt sich nicht teilen.
    expect(() =>
      einfuegeDateien(woche, "paul", [{ user_id: "paul", kw: "2026-W01", content: "x".repeat(101_000) }]),
    ).toThrow(/2026-W01|zu groß/);
  });

  it("bricht bei einer Zeile eines anderen Athleten ab, statt fremde Daten zu tragen", () => {
    expect(() =>
      einfuegeDateien(woche, "paul", [{ user_id: "jonas", kw: "2026-W01", content: "" }]),
    ).toThrow(/jonas/);
  });
});

describe("loeschDatei", () => {
  const alle = new Set(SPIEGEL_TABELLEN.map((t) => t.name));

  it("löscht die Fassungen vor den Einträgen, sonst halten die Fremdschlüssel nicht", () => {
    const sql = loeschDatei("paul", alle);

    expect(sql.indexOf("DELETE FROM steuerung_fassung")).toBeLessThan(sql.indexOf("DELETE FROM steuerung_eintrag"));
    expect(sql).toContain("DELETE FROM steuerung_umzug WHERE user_id = 'paul';");
    expect(sql.match(/DELETE/g)).toHaveLength(SPIEGEL_TABELLEN.length);
  });

  it("fügt die Einträge vor den Fassungen ein", () => {
    const namen = SPIEGEL_TABELLEN.map((t) => t.name);

    expect(namen.indexOf("steuerung_eintrag")).toBeLessThan(namen.indexOf("steuerung_fassung"));
  });

  it("löscht nur Tabellen, die es auf Staging gibt", () => {
    const sql = loeschDatei("paul", new Set(["koerperdaten", "steuerungsplan", "steuerung_woche"]));

    expect(sql.match(/DELETE/g)).toHaveLength(3);
    expect(sql).not.toContain("steuerung_fassung");
  });
});

describe("kvSchluessel", () => {
  it("spiegelt nur die beiden Zugänge, nie Identität, Profil oder Zustände", () => {
    const keys = kvSchluessel("paul");

    expect(keys).toEqual(["user:paul:finalsurge", "user:paul:garmin"]);
    for (const nie of [
      "user:paul:profile",
      "user:paul:connector",
      "user:paul:garmin:fehler",
      "user:paul:finalsurge:fehler",
      "user:paul:garmin:erstbefuellung",
      "user:paul:finalsurge:session",
    ]) {
      expect(keys).not.toContain(nie);
    }
  });
});

describe("pruefeZielStaging", () => {
  it("lässt einen Schreibaufruf gegen Staging durch", () => {
    expect(() =>
      pruefeZielStaging(["d1", "execute", "athlete-staging", "--remote", "--file", "a.sql", "--env", "staging"]),
    ).not.toThrow();
    expect(() =>
      pruefeZielStaging(["kv", "bulk", "put", "a.json", "--binding", "SESSION_KV", "--remote", "--env", "staging"]),
    ).not.toThrow();
  });

  it.each([
    [["d1", "execute", "athlete-staging", "--remote"]],
    [["d1", "execute", "athlete-staging", "--remote", "--env"]],
    [["d1", "execute", "athlete-staging", "--remote", "--env", "production"]],
    [["d1", "execute", "athlete-staging", "--remote", "--env=production"]],
    [["d1", "execute", "athlete-staging", "--env", "staging", "--env", "production"]],
    [["d1", "execute", "athlete-staging", "--env", "staging", "-e", "production"]],
    [["d1", "execute", "athlete-staging", "--env", "staging", "--env=production"]],
    [["d1", "execute", "athlete-mcp-koerperdaten", "--remote", "--file", "a.sql", "--env", "staging"]],
    [["kv", "bulk", "put", "a.json", "--namespace-id", "b5f5aa9024b141608a93ef7388aed64d", "--env", "staging"]],
  ])("verweigert jeden Schreibaufruf, der nicht eindeutig Staging trifft: %j", (argv) => {
    expect(() => pruefeZielStaging(argv)).toThrow();
  });
});
