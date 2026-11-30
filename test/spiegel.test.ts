import { describe, expect, it } from "vitest";

import {
  einfuegeDateien,
  kvSchluessel,
  leseAbfrage,
  pruefeZielDev,
  sqlLiteral,
  SPIEGEL_TABELLEN,
} from "../scripts/spiegel.js";

/**
 * Die reine Logik des Spiegels prod→dev (Issue #82). Gegen Cloudflare läuft hier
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

  it("löscht zuerst die Zeilen dieses Athleten und fügt dann ein — mit Escaping", () => {
    const [datei, ...rest] = einfuegeDateien(woche, "paul", [
      { user_id: "paul", kw: "2026-W48", content: "# Woche\nIt's ok" },
    ]);

    expect(rest).toEqual([]);
    expect(datei).toBe(
      "DELETE FROM steuerung_woche WHERE user_id = 'paul';\n"
        + "INSERT INTO steuerung_woche (user_id, kw, content) VALUES ('paul', '2026-W48', '# Woche\nIt''s ok');\n",
    );
  });

  it("löscht auch dann, wenn prod für diesen Athleten nichts hat", () => {
    expect(einfuegeDateien(woche, "paul", [])).toEqual([
      "DELETE FROM steuerung_woche WHERE user_id = 'paul';\n",
    ]);
  });

  it("teilt größere Mengen auf mehrere Dateien, das Löschen nur in der ersten", () => {
    const zeilen = Array.from({ length: 5 }, (_, i) => ({
      user_id: "paul",
      kw: `2026-W0${i}`,
      content: "x".repeat(40),
    }));

    const dateien = einfuegeDateien(woche, "paul", zeilen, 250);

    expect(dateien.length).toBeGreaterThan(1);
    expect(dateien.join("").match(/DELETE/g)).toHaveLength(1);
    expect(dateien[0]!.startsWith("DELETE")).toBe(true);
    expect(dateien.join("").match(/INSERT/g)).toHaveLength(5);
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

describe("pruefeZielDev", () => {
  it("lässt einen Schreibaufruf gegen dev durch", () => {
    expect(() =>
      pruefeZielDev(["d1", "execute", "athlete-dev-koerperdaten", "--remote", "--file", "a.sql"]),
    ).not.toThrow();
    expect(() =>
      pruefeZielDev(["kv", "bulk", "put", "a.json", "--binding", "SESSION_KV", "--remote"]),
    ).not.toThrow();
  });

  it.each([
    [["d1", "execute", "athlete-dev-koerperdaten", "--remote", "--env", "production"]],
    [["d1", "execute", "athlete-dev-koerperdaten", "--remote", "--env=production"]],
    [["d1", "execute", "athlete-mcp-koerperdaten", "--remote", "--file", "a.sql"]],
    [["kv", "bulk", "put", "a.json", "--namespace-id", "b5f5aa9024b141608a93ef7388aed64d"]],
  ])("verweigert jeden Schreibaufruf, der prod treffen könnte: %j", (argv) => {
    expect(() => pruefeZielDev(argv)).toThrow();
  });
});
