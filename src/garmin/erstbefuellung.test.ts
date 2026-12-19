import { describe, it, expect, vi } from "vitest";

import { garminAttrappe } from "./fixtures/aktivitaetAttrappen.js";
import { AKTIVITAET_LAUF } from "./fixtures/personalApiAntworten.js";
import type { Koerperdaten } from "./formatKoerperdaten.js";
import { GarminAbrufFehler } from "./garminClient.js";
import type { GarminClient } from "./garminClient.js";
import { GarminKeyFehlt, GarminKeyUngueltig } from "./garminZugang.js";
import { fehlerKey } from "../verbindungen.js";

import { speicherArchiv } from "./fixtures/aktivitaetAttrappen.js";
import { addDays } from "./koerperdatenNachlauf.js";

import {
  ERSTBEFUELLUNG_AKTIVITAETEN_JE_NACHRICHT,
  ERSTBEFUELLUNG_STILLSTAND_MS,
  ERSTBEFUELLUNG_VERSUCHE,
  holeErstbefuellungsMonat,
  wiederholungsPause,
  erstbefuellungKey,
  erstbefuellungStart,
  erstbefuellungsMonate,
  erstbefuellungsStand,
  leseErstbefuellung,
  monatsKey,
  offeneErstbefuellungsTage,
  starteErstbefuellung,
} from "./erstbefuellung.js";
import type {
  ErstbefuellungArchive,
  ErstbefuellungAuftrag,
  ErstbefuellungNachricht,
  MonatsStand,
} from "./erstbefuellung.js";

/** Fake-KV über einer Map, mit Bulk-Get wie im echten KV. */
export function fakeKv(inhalt: Record<string, string> = {}) {
  const daten = new Map(Object.entries(inhalt));
  const schreibvorgaenge: string[] = [];
  const kv = {
    async get(key: string | string[]) {
      if (Array.isArray(key)) return new Map(key.map((k) => [k, daten.get(k) ?? null]));
      return daten.get(key) ?? null;
    },
    async put(key: string, wert: string) {
      daten.set(key, wert);
      schreibvorgaenge.push(key);
    },
    async delete(key: string) {
      daten.delete(key);
    },
  };
  return Object.assign(kv as unknown as KVNamespace, { daten, schreibvorgaenge });
}

/** Alle Tage von start bis end. */
function tage(start: string, end: string): string[] {
  const t: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) t.push(d);
  return t;
}

/**
 * Beide Archive im Speicher: Körperdaten als Menge vorhandener Tage, die mitschreibt,
 * was upsertet wurde; Aktivitäten wie im Import-Test.
 */
export function archive(vorhandeneKoerperdaten: string[] = [], abgefragt: string[] = []) {
  const koerperdatenTage = new Set(vorhandeneKoerperdaten);
  const upserts: string[] = [];
  const aktivitaeten = speicherArchiv();
  for (const t of abgefragt) aktivitaeten.tage.add(t);
  const a: ErstbefuellungArchive = {
    koerperdaten: {
      async vorhandeneTage(_u, start, end) {
        return new Set([...koerperdatenTage].filter((d) => d >= start && d <= end));
      },
      async upsert(_u, date) {
        koerperdatenTage.add(date);
        upserts.push(date);
      },
    },
    aktivitaeten,
  };
  return Object.assign(a, { upserts, aktivitaeten });
}

/** Eine Queue, die nur festhält, was eingereiht wurde. */
export function fakeQueue() {
  const gesendet: ErstbefuellungNachricht[] = [];
  const queue = {
    async send(body: ErstbefuellungNachricht) {
      gesendet.push(body);
    },
    async sendBatch(nachrichten: Iterable<{ body: ErstbefuellungNachricht }>) {
      for (const n of nachrichten) gesendet.push(n.body);
    },
  };
  return Object.assign(queue as unknown as Queue<ErstbefuellungNachricht>, { gesendet });
}

const BEGONNEN = "2026-11-30T20:00:00.000Z";
const AUFTRAG: ErstbefuellungAuftrag = { begonnen: BEGONNEN, monate: ["2026-11", "2026-10", "2026-09"] };

function stand(over: Partial<MonatsStand> = {}): MonatsStand {
  return {
    lauf: BEGONNEN,
    status: "fertig",
    versuche: 1,
    aktualisiert: "2026-11-30T20:05:00.000Z",
    geschrieben: 10,
    importiert: 3,
    ...over,
  };
}

const KURZ_DANACH = new Date("2026-11-30T20:10:00.000Z");

describe("erstbefuellungsMonate", () => {
  it("schneidet das Jahr in Kalendermonate, die neuesten zuerst", () => {
    const monate = erstbefuellungsMonate("2026-11-30");

    expect(erstbefuellungStart("2026-11-30")).toBe("2025-12-01");
    expect(monate).toHaveLength(12);
    expect(monate[0]).toEqual({ monat: "2026-11", start: "2026-11-01", end: "2026-11-30" });
    expect(monate[1]).toEqual({ monat: "2026-10", start: "2026-10-01", end: "2026-10-31" });
    expect(monate.at(-1)).toEqual({ monat: "2025-12", start: "2025-12-01", end: "2025-12-31" });
  });

  it("schneidet den laufenden und den ältesten Monat am Fenster ab", () => {
    const monate = erstbefuellungsMonate("2026-12-01");

    expect(monate).toHaveLength(13);
    expect(monate[0]).toEqual({ monat: "2026-12", start: "2026-12-01", end: "2026-12-01" });
    expect(monate.at(-1)).toEqual({ monat: "2025-12", start: "2025-12-02", end: "2025-12-31" });
  });

  it("kennt Schaltjahre", () => {
    const februar = erstbefuellungsMonate("2028-03-15").find((m) => m.monat === "2028-02");

    expect(februar).toEqual({ monat: "2028-02", start: "2028-02-01", end: "2028-02-29" });
  });
});

describe("erstbefuellungsStand", () => {
  it("läuft, solange ein Monat keinen Abschluss hat, und zählt den Fortschritt", () => {
    const lauf = erstbefuellungsStand(
      AUFTRAG,
      new Map([["2026-11", stand()], ["2026-10", stand({ status: "wartet", versuche: 2 })]]),
      KURZ_DANACH,
    );

    expect(lauf).toEqual({
      status: "laeuft",
      begonnen: BEGONNEN,
      aktualisiert: "2026-11-30T20:05:00.000Z",
      monate: 3,
      monateFertig: 1,
      monateGescheitert: 0,
      geschrieben: 20,
      importiert: 6,
    });
  });

  it("ist fertig, wenn jeder Monat abgeschlossen ist — auch mit gescheiterten darunter", () => {
    const lauf = erstbefuellungsStand(
      AUFTRAG,
      new Map([
        ["2026-11", stand()],
        ["2026-10", stand({ status: "gescheitert" })],
        ["2026-09", stand({ aktualisiert: "2026-11-30T20:09:00.000Z" })],
      ]),
      KURZ_DANACH,
    );

    expect(lauf).toMatchObject({ status: "fertig", monateFertig: 2, monateGescheitert: 1 });
    expect(lauf.aktualisiert).toBe("2026-11-30T20:09:00.000Z");
  });

  it("ist gescheitert, wenn kein einziger Monat durchkam", () => {
    const g = stand({ status: "gescheitert", geschrieben: 0, importiert: 0 });
    const lauf = erstbefuellungsStand(
      AUFTRAG,
      new Map([["2026-11", g], ["2026-10", g], ["2026-09", g]]),
      KURZ_DANACH,
    );

    expect(lauf.status).toBe("gescheitert");
  });

  it("gilt als abgebrochen, wenn sich zu lange nichts bewegt hat — dann sperrt er nicht mehr", () => {
    const spaeter = new Date(Date.parse("2026-11-30T20:05:00.000Z") + ERSTBEFUELLUNG_STILLSTAND_MS + 1);

    const lauf = erstbefuellungsStand(AUFTRAG, new Map([["2026-11", stand()]]), spaeter);

    expect(lauf.status).toBe("abgebrochen");
  });

  it("zählt den Stand eines früheren Laufs nicht mit", () => {
    const alt = stand({ lauf: "2026-01-01T00:00:00.000Z" });

    const lauf = erstbefuellungsStand(AUFTRAG, new Map([["2026-11", alt]]), KURZ_DANACH);

    expect(lauf).toMatchObject({ status: "laeuft", monateFertig: 0, geschrieben: 0, aktualisiert: BEGONNEN });
  });
});

describe("leseErstbefuellung", () => {
  it("liest Auftrag und Monate in einem Zug", async () => {
    const kv = fakeKv({
      [erstbefuellungKey("paul")]: JSON.stringify(AUFTRAG),
      [monatsKey("paul", "2026-11")]: JSON.stringify(stand()),
    });

    expect(await leseErstbefuellung(kv, "paul", KURZ_DANACH)).toMatchObject({
      status: "laeuft",
      monate: 3,
      monateFertig: 1,
    });
  });

  it("liefert null ohne Auftrag, bei unlesbarem und beim Zustand von vor der Queue", async () => {
    expect(await leseErstbefuellung(fakeKv(), "paul")).toBeNull();
    expect(await leseErstbefuellung(fakeKv({ [erstbefuellungKey("paul")]: "{" }), "paul")).toBeNull();
    const vorher = JSON.stringify({ status: "fertig", begonnen: BEGONNEN, offen: 30, geschrieben: 30, gescheitert: 0 });
    expect(await leseErstbefuellung(fakeKv({ [erstbefuellungKey("paul")]: vorher }), "paul")).toBeNull();
  });
});

describe("offeneErstbefuellungsTage", () => {
  it("nennt jeden Tag des Jahres, dem Körperdaten oder abgefragte Aktivitäten fehlen", async () => {
    const jahr = tage("2025-12-01", "2026-11-30");
    const a = archive(
      jahr.filter((d) => d !== "2026-03-01"),
      jahr.filter((d) => d !== "2026-11-30" && d !== "2026-03-01"),
    );

    expect(await offeneErstbefuellungsTage(a, "paul", "2026-11-30")).toEqual(["2026-03-01", "2026-11-30"]);
  });
});

describe("starteErstbefuellung", () => {
  const HEUTE = "2026-11-30";
  const JETZT = new Date(BEGONNEN);

  it("reiht je offenen Monat eine Nachricht ein, die neuesten zuerst, und schreibt den Auftrag", async () => {
    // Körperdaten seit langem da, Aktivitäten erst ab Oktober abgefragt — wie bei den
    // Bestandsathleten nach dem Umstieg.
    const jahr = tage("2025-12-01", HEUTE);
    const a = archive(jahr, tage("2026-10-01", HEUTE));
    const kv = fakeKv();
    const queue = fakeQueue();

    const lauf = await starteErstbefuellung({ kv, queue, archive: a, userId: "paul", heute: HEUTE, jetzt: JETZT });

    expect(queue.gesendet.map((n) => n.monat)).toEqual([
      "2026-09", "2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02", "2026-01", "2025-12",
    ]);
    expect(queue.gesendet[0]).toEqual({
      userId: "paul",
      lauf: BEGONNEN,
      monat: "2026-09",
      start: "2026-09-01",
      end: "2026-09-30",
    });
    expect(JSON.parse(kv.daten.get(erstbefuellungKey("paul"))!)).toEqual({
      begonnen: BEGONNEN,
      monate: queue.gesendet.map((n) => n.monat),
    });
    expect(lauf).toMatchObject({ status: "laeuft", monate: 10, monateFertig: 0 });
  });

  it("stößt nichts an und schreibt nichts, wenn das Jahr vollständig ist", async () => {
    const jahr = tage("2025-12-01", HEUTE);
    const kv = fakeKv();
    const queue = fakeQueue();

    const lauf = await starteErstbefuellung({
      kv, queue, archive: archive(jahr, jahr), userId: "paul", heute: HEUTE, jetzt: JETZT,
    });

    expect(lauf).toBeNull();
    expect(queue.gesendet).toEqual([]);
    expect(kv.schreibvorgaenge).toEqual([]);
  });

  it("reiht nichts doppelt ein, solange ein Lauf läuft", async () => {
    const kv = fakeKv({ [erstbefuellungKey("paul")]: JSON.stringify(AUFTRAG) });
    const queue = fakeQueue();

    const lauf = await starteErstbefuellung({
      kv, queue, archive: archive(), userId: "paul", heute: HEUTE, jetzt: KURZ_DANACH,
    });

    expect(lauf).toMatchObject({ status: "laeuft", begonnen: BEGONNEN });
    expect(queue.gesendet).toEqual([]);
    expect(kv.schreibvorgaenge).toEqual([]);
  });

  it("setzt einen abgebrochenen Lauf fort — mit den Monaten, in denen noch etwas fehlt", async () => {
    const kv = fakeKv({ [erstbefuellungKey("paul")]: JSON.stringify(AUFTRAG) });
    const queue = fakeQueue();
    const spaeter = new Date(Date.parse(BEGONNEN) + ERSTBEFUELLUNG_STILLSTAND_MS + 1);
    const jahr = tage("2025-12-01", HEUTE);
    // Nur der November fehlt noch.
    const a = archive(jahr, jahr.filter((d) => d < "2026-11-01"));

    const lauf = await starteErstbefuellung({ kv, queue, archive: a, userId: "paul", heute: HEUTE, jetzt: spaeter });

    expect(queue.gesendet.map((n) => n.monat)).toEqual(["2026-11"]);
    expect(lauf).toMatchObject({ status: "laeuft", monate: 1, begonnen: spaeter.toISOString() });
  });
});

describe("wiederholungsPause", () => {
  it("wächst mit jedem Versuch und bleibt unter einer halben Stunde", () => {
    expect(wiederholungsPause(1)).toBe(60);
    expect(wiederholungsPause(2)).toBe(120);
    expect(wiederholungsPause(3)).toBe(240);
    expect(wiederholungsPause(10)).toBe(1800);
  });
});

describe("holeErstbefuellungsMonat", () => {
  const OKTOBER: ErstbefuellungNachricht = {
    userId: "paul",
    lauf: BEGONNEN,
    monat: "2026-10",
    start: "2026-10-01",
    end: "2026-10-31",
  };
  const LAUF_OKT = { ...AKTIVITAET_LAUF, activityId: 7001, startTimeLocal: "2026-10-12 08:00:00" };
  const stille = { log: () => {}, logFehler: () => {} };

  /** Der Live-Pfad der Körperdaten im Test: dicht jeder Tag. */
  function koerperdatenLive() {
    return vi.fn(async (_c: GarminClient, start: string, end: string) =>
      tage(start, end).map((date): Koerperdaten => ({
        date, hrv: null, sleep: null, stress: null, body_battery: null, vo2max: null,
      })),
    );
  }

  function monat(over: Partial<Parameters<typeof holeErstbefuellungsMonat>[0]> = {}) {
    const quelle = garminAttrappe([LAUF_OKT]);
    const fetchLive = koerperdatenLive();
    const kv = fakeKv();
    const a = archive();
    const optionen = {
      kv,
      archive: a,
      nachricht: OKTOBER,
      versuch: 1,
      buildClient: vi.fn(async () => quelle as unknown as GarminClient),
      fetchLive,
      jetzt: () => KURZ_DANACH,
      ...stille,
      ...over,
    };
    return { optionen, quelle, fetchLive, kv: optionen.kv as ReturnType<typeof fakeKv>, a: optionen.archive as ReturnType<typeof archive> };
  }

  function standVon(kv: ReturnType<typeof fakeKv>, m = "2026-10"): MonatsStand {
    return JSON.parse(kv.daten.get(monatsKey("paul", m))!);
  }

  it("holt die fehlenden Körperdaten und Aktivitäten des Monats und meldet ihn fertig", async () => {
    const { optionen, kv, a, fetchLive } = monat();

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "fertig" });

    expect(fetchLive).toHaveBeenCalledWith(expect.anything(), "2026-10-01", "2026-10-31");
    expect(a.upserts).toHaveLength(31);
    expect([...a.aktivitaeten.zeilen.keys()]).toEqual([7001]);
    expect(a.aktivitaeten.tage.size).toBe(31);
    expect(standVon(kv)).toMatchObject({ lauf: BEGONNEN, status: "fertig", geschrieben: 31, importiert: 1, versuche: 1 });
  });

  it("fragt Garmin gar nicht, wenn im Monat nichts fehlt", async () => {
    const okt = tage("2026-10-01", "2026-10-31");
    const { optionen, kv } = monat({ archive: archive(okt, okt) });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "fertig" });
    expect(optionen.buildClient).not.toHaveBeenCalled();
    expect(standVon(kv).status).toBe("fertig");
  });

  it("holt nur die fehlenden Tage — eine doppelte Nachricht lädt nichts zweimal", async () => {
    const { optionen, quelle, fetchLive } = monat();
    await holeErstbefuellungsMonat(optionen);
    quelle.getAktivitaetFit.mockClear();
    fetchLive.mockClear();

    // Zweite Zustellung desselben Monats, aus einem neuen Auftrag: Der Monats-Stand
    // gehört einem anderen Lauf, das Archiv aber ist voll.
    const zweite = { ...optionen, nachricht: { ...OKTOBER, lauf: "2026-12-01T00:00:00.000Z" } };
    expect(await holeErstbefuellungsMonat(zweite)).toEqual({ art: "fertig" });
    expect(fetchLive).not.toHaveBeenCalled();
    expect(quelle.getAktivitaetFit).not.toHaveBeenCalled();
  });

  it("lässt einen schon abgeschlossenen Monat desselben Laufs unberührt", async () => {
    const kv = fakeKv({ [monatsKey("paul", "2026-10")]: JSON.stringify(stand({ status: "fertig" })) });
    const { optionen } = monat({ kv });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "fertig" });
    expect(optionen.buildClient).not.toHaveBeenCalled();
    expect(kv.schreibvorgaenge).toEqual([]);
  });

  it("wiederholt mit wachsender Pause, wenn Garmin den Monat nicht liefert", async () => {
    const fetchLive = vi.fn(async () => {
      throw new GarminAbrufFehler(503, "/usersummary-service");
    });
    const { optionen, kv } = monat({ fetchLive, versuch: 2 });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "wiederholen", pauseSekunden: 120 });
    expect(standVon(kv)).toMatchObject({ status: "wartet", versuche: 2 });
  });

  it("gibt nach dem letzten Versuch auf und meldet den Monat gescheitert", async () => {
    const fetchLive = vi.fn(async () => {
      throw new GarminAbrufFehler(503, "/usersummary-service");
    });
    const { optionen, kv } = monat({ fetchLive, versuch: ERSTBEFUELLUNG_VERSUCHE });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "gescheitert" });
    expect(standVon(kv)).toMatchObject({ status: "gescheitert", versuche: ERSTBEFUELLUNG_VERSUCHE });
  });

  it("hört bei einem 429 sofort auf und holt beim nächsten Versuch nur den Rest", async () => {
    const zweiter = { ...AKTIVITAET_LAUF, activityId: 7002, startTimeLocal: "2026-10-20 08:00:00" };
    const quelle = garminAttrappe([zweiter, LAUF_OKT]);
    quelle.getAktivitaetFit.mockRejectedValueOnce(new GarminAbrufFehler(429, "/download-service"));
    const { optionen, a } = monat({ buildClient: vi.fn(async () => quelle as unknown as GarminClient) });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "wiederholen", pauseSekunden: 60 });
    // Der zweite Download ging gar nicht erst raus.
    expect(quelle.getAktivitaetFit).toHaveBeenCalledTimes(1);

    expect(await holeErstbefuellungsMonat({ ...optionen, versuch: 2 })).toEqual({ art: "fertig" });
    expect([...a.aktivitaeten.zeilen.keys()].sort()).toEqual([7001, 7002]);
    expect(quelle.getAktivitaetFit).toHaveBeenCalledTimes(3);
  });

  it("setzt einen Monat mit mehr Aktivitäten als eine Nachricht lädt fort, die neuesten zuerst", async () => {
    const viele = Array.from({ length: ERSTBEFUELLUNG_AKTIVITAETEN_JE_NACHRICHT + 2 }, (_, i) => ({
      ...AKTIVITAET_LAUF,
      activityId: 8000 + i,
      startTimeLocal: `${addDays("2026-10-31", -(i % 31))} ${String(23 - Math.floor(i / 31)).padStart(2, "0")}:00:00`,
    }));
    const quelle = garminAttrappe(viele);
    const { optionen, kv, a } = monat({ buildClient: vi.fn(async () => quelle as unknown as GarminClient) });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "weiter" });
    expect(a.aktivitaeten.zeilen.size).toBe(ERSTBEFUELLUNG_AKTIVITAETEN_JE_NACHRICHT);
    expect(a.aktivitaeten.zeilen.has(8000)).toBe(true);
    expect(standVon(kv)).toMatchObject({ status: "wartet", importiert: ERSTBEFUELLUNG_AKTIVITAETEN_JE_NACHRICHT });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "fertig" });
    expect(a.aktivitaeten.zeilen.size).toBe(viele.length);
    // Gezählt wird über beide Nachrichten hinweg.
    expect(standVon(kv).importiert).toBe(viele.length);
  });

  it("gibt ohne gültigen Key sofort auf, ohne Fehler-Marker", async () => {
    const { optionen, kv } = monat({
      buildClient: vi.fn(async () => {
        throw new GarminKeyFehlt("paul");
      }),
    });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "gescheitert" });
    expect(kv.daten.has(fehlerKey("paul", "garmin"))).toBe(false);
  });

  it("wiederholt nicht, wenn Garmin den Key ablehnt — ein neuer Versuch liefe in dasselbe", async () => {
    const fetchLive = vi.fn(async () => {
      throw new GarminKeyUngueltig(401);
    });
    const { optionen, kv } = monat({ fetchLive });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "gescheitert" });
    expect(kv.daten.has(fehlerKey("paul", "garmin"))).toBe(true);
  });
});
