import { describe, expect, it, vi } from "vitest";

import type { Koerperdaten } from "~~/shared/garmin/formatKoerperdaten";
import { GarminAbrufFehler } from "~~/shared/garmin/garminClient";
import type { GarminClient } from "~~/shared/garmin/garminClient";
import { GARMIN_KEY_ABGELEHNT, GarminKeyUngueltig } from "~~/shared/garmin/garminZugang";
import { holeKoerperdatenTage } from "~~/shared/garmin/koerperdatenHolLauf";
import { addDays } from "~~/shared/garmin/koerperdatenNachlauf";
import { FEHLER_MELDUNG } from "~~/shared/verbindungen";

/**
 * Der Hol-Lauf ist die Schleife, die Cron und Erstbefüllung gemeinsam haben (Issue
 * #55). Beide Aufrufer haben ihre eigenen Tests; hier steht das, was **nur** dem
 * gemeinsamen Stück gehört — allen voran die asymmetrische Marker-Regel, deren
 * Verdopplung der Anlass für dieses Modul war.
 */

const MARKER = "user:paul:garmin:fehler";
const client = {} as GarminClient;
const stilleLogs = { log: () => {}, logFehler: () => {} };

/** Fake-KV, das nur festhält, was geschrieben und gelöscht wurde. */
function fakeKv() {
  const inhalt = new Map<string, string>();
  const kv = {
    async get(key: string) {
      return inhalt.get(key) ?? null;
    },
    async put(key: string, wert: string) {
      inhalt.set(key, wert);
    },
    async delete(key: string) {
      inhalt.delete(key);
    },
  };
  return Object.assign(kv as unknown as KVNamespace, { inhalt });
}

/** Eine leere, aber formgültige Körperdaten-Zeile. */
function tag(date: string): Koerperdaten {
  return {
    date,
    hrv: null,
    sleep: null,
    stress: null,
    body_battery: null,
    vo2max: null,
  };
}

/** Der Live-Pfad im Test: liefert dicht jeden Tag des angefragten Zeitraums. */
async function zeitraum(_c: GarminClient, start: string, end: string) {
  const tage: Koerperdaten[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) tage.push(tag(d));
  return tage;
}

/** Ein Live-Pfad, der für Zeiträume, die `tag` enthalten, scheitert. */
function scheitertBei(kaputt: string, fehler: Error = new Error("Garmin 500")) {
  return async (c: GarminClient, start: string, end: string) => {
    if (start <= kaputt && kaputt <= end) throw fehler;
    return zeitraum(c, start, end);
  };
}

/** Archiv, das mitschreibt, welche Tage upsertet wurden. */
function fakeArchiv() {
  const geschrieben: string[] = [];
  return {
    archiv: {
      async upsert(_userId: string, date: string) {
        geschrieben.push(date);
      },
    },
    geschrieben,
  };
}

function lauf(overrides: Partial<Parameters<typeof holeKoerperdatenTage>[0]> = {}) {
  const { archiv } = fakeArchiv();
  return holeKoerperdatenTage({
    kv: fakeKv(),
    archiv,
    userId: "paul",
    tage: [],
    etikett: "Testlauf",
    buildClient: async () => client,
    fetchLive: zeitraum,
    warte: async () => {},
    ...stilleLogs,
    ...overrides,
  });
}

describe("holeKoerperdatenTage", () => {
  it("holt die übergebenen Tage und bilanziert sie", async () => {
    const { archiv, geschrieben } = fakeArchiv();

    const bilanz = await lauf({
      archiv,
      tage: ["2026-03-01", "2026-03-02", "2026-03-03"],
    });

    expect(geschrieben).toEqual(["2026-03-01", "2026-03-02", "2026-03-03"]);
    expect(bilanz).toEqual({ offen: 3, geschrieben: 3, gescheitert: [] });
  });

  it("holt nah beieinanderliegende Tage in einem Zeitraum, schreibt aber nur die gebrauchten", async () => {
    const { archiv, geschrieben } = fakeArchiv();
    const fetchLive = vi.fn(zeitraum);

    await lauf({ archiv, tage: ["2026-03-01", "2026-03-10"], fetchLive });

    expect(fetchLive).toHaveBeenCalledTimes(1);
    expect(fetchLive).toHaveBeenCalledWith(client, "2026-03-01", "2026-03-10");
    expect(geschrieben).toEqual(["2026-03-01", "2026-03-10"]);
  });

  it("teilt weit auseinanderliegende Tage in Stücke von höchstens 31 Tagen", async () => {
    const fetchLive = vi.fn(zeitraum);

    await lauf({ tage: ["2026-01-01", "2026-01-31", "2026-02-01"], fetchLive });

    expect(fetchLive.mock.calls.map(([, s, e]) => [s, e])).toEqual([
      ["2026-01-01", "2026-01-31"],
      ["2026-02-01", "2026-02-01"],
    ]);
  });

  it("sammelt die Tage eines gescheiterten Stücks, statt den Lauf abzubrechen", async () => {
    const { archiv, geschrieben } = fakeArchiv();

    const bilanz = await lauf({
      archiv,
      tage: ["2026-01-01", "2026-03-01", "2026-03-02"],
      fetchLive: scheitertBei("2026-01-01"),
    });

    expect(bilanz).toEqual({
      offen: 3,
      geschrieben: 2,
      gescheitert: ["2026-01-01"],
    });
    expect(geschrieben).toEqual(["2026-03-01", "2026-03-02"]);
  });

  it("bricht ab, wenn Garmin den Key ablehnt — jedes weitere Stück liefe in dasselbe", async () => {
    const fetchLive = vi.fn(scheitertBei("2026-01-01", new GarminKeyUngueltig(401)));

    const bilanz = await lauf({ tage: ["2026-01-01", "2026-03-01"], fetchLive });

    expect(fetchLive).toHaveBeenCalledTimes(1);
    expect(bilanz.gescheitert).toEqual(["2026-01-01", "2026-03-01"]);
    // Damit die Erstbefüllung den Monat nicht wiederholt — ein neuer Versuch liefe in
    // dieselbe Ablehnung (Issue #78).
    expect(bilanz.keyAbgelehnt).toBe(true);
  });

  it("meldet ein 429 in der Bilanz, ein anderer Fehler setzt es nicht", async () => {
    const limit = await lauf({
      tage: ["2026-01-01"],
      fetchLive: scheitertBei("2026-01-01", new GarminAbrufFehler(429, "/pfad")),
    });
    const stoerung = await lauf({
      tage: ["2026-01-01"],
      fetchLive: scheitertBei("2026-01-01", new GarminAbrufFehler(500, "/pfad")),
    });

    expect(limit.rateLimit).toBe(true);
    expect(stoerung.rateLimit).toBeUndefined();
  });

  it("wirft, wenn der Client gar nicht erst entsteht", async () => {
    // Kein Tag, der scheitert, sondern ein Lauf, der nicht stattfindet — die
    // Aufrufer hinterlassen dafür verschiedene Spuren und brauchen den Fehler.
    await expect(
      lauf({
        tage: ["2026-03-01"],
        buildClient: async () => {
          throw new Error("kein Key");
        },
      }),
    ).rejects.toThrow("kein Key");
  });

  it("pausiert zwischen den Stücken, aber nicht vor dem ersten", async () => {
    const pausen: number[] = [];

    await lauf({
      tage: ["2026-01-01", "2026-03-01", "2026-05-01"],
      pauseMs: 1000,
      warte: async (ms) => {
        pausen.push(ms);
      },
    });

    expect(pausen).toEqual([1000, 1000]);
  });

  it("pausiert ohne `pauseMs` gar nicht", async () => {
    const warte = vi.fn(async () => {});

    await lauf({ tage: ["2026-01-01", "2026-03-01"], warte });

    expect(warte).not.toHaveBeenCalled();
  });

  it("meldet eine Bilanzzeile unter dem Etikett des Aufrufers", async () => {
    const log = vi.fn();

    await lauf({
      tage: ["2026-01-01", "2026-03-02"],
      etikett: "Cron Körperdaten",
      fetchLive: scheitertBei("2026-03-02"),
      log,
    });

    expect(log).toHaveBeenCalledWith(
      "Cron Körperdaten paul: 2 offen, 1 geschrieben, 1 gescheitert (2026-03-02)",
    );
  });
});

/**
 * Die Regel, die vorher zweimal dastand: Ein geschriebener Tag beweist, dass die
 * Verbindung trägt; kaputt ist sie erst, wenn kein einziger offener Tag durchkam.
 */
describe("holeKoerperdatenTage und der Fehler-Marker", () => {
  it("setzt ihn, wenn kein einziger Tag durchkam", async () => {
    const kv = fakeKv();

    await lauf({
      kv,
      tage: ["2026-03-01", "2026-03-02"],
      fetchLive: scheitertBei("2026-03-01"),
    });

    expect(JSON.parse(kv.inhalt.get(MARKER)!).meldung).toBe(FEHLER_MELDUNG.garmin);
  });

  it("schreibt bei einem abgelehnten Key den Satz, der zum neuen Key schickt", async () => {
    const kv = fakeKv();

    await lauf({
      kv,
      tage: ["2026-03-01"],
      fetchLive: scheitertBei("2026-03-01", new GarminKeyUngueltig(401)),
    });

    expect(JSON.parse(kv.inhalt.get(MARKER)!).meldung).toBe(GARMIN_KEY_ABGELEHNT);
  });

  it("lässt ein einzelnes gescheitertes Stück die Verbindung nicht kaputtschreiben", async () => {
    const kv = fakeKv();

    await lauf({
      kv,
      tage: ["2026-01-01", "2026-03-02"],
      fetchLive: scheitertBei("2026-03-02"),
    });

    expect(kv.inhalt.has(MARKER)).toBe(false);
  });

  it("löscht ihn, sobald wieder ein Tag durchkommt", async () => {
    const kv = fakeKv();
    await kv.put(MARKER, JSON.stringify({ meldung: "von gestern" }));

    await lauf({ kv, tage: ["2026-03-01"] });

    expect(kv.inhalt.has(MARKER)).toBe(false);
  });

  it("rührt ihn nicht an, wenn nichts offen war", async () => {
    // Ein Lauf ohne Tage sagt über die Verbindung nichts — weder das eine noch das
    // andere. Genau der Fall der wiederholten Erstbefüllung auf vollem Archiv.
    const kv = fakeKv();
    await kv.put(MARKER, JSON.stringify({ meldung: "von gestern" }));

    const bilanz = await lauf({ kv, tage: [] });

    expect(bilanz).toEqual({ offen: 0, geschrieben: 0, gescheitert: [] });
    expect(kv.inhalt.get(MARKER)).toBe(JSON.stringify({ meldung: "von gestern" }));
  });
});
