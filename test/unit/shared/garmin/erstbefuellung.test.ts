import { describe, it, expect, vi } from "vitest";

import { garminAttrappe } from "../../../helpers/garmin/aktivitaetAttrappen";
import { AKTIVITAET_LAUF } from "../../../helpers/garmin/personalApiAntworten";
import type { Koerperdaten } from "~~/shared/garmin/formatKoerperdaten";
import { GarminAbrufFehler } from "~~/shared/garmin/garminClient";
import type { GarminClient } from "~~/shared/garmin/garminClient";
import { GarminKeyFehlt, GarminKeyUngueltig } from "~~/shared/garmin/garminZugang";
import { fehlerKey } from "~~/shared/verbindungen";

import { speicherArchiv } from "../../../helpers/garmin/aktivitaetAttrappen";
import { addDays } from "~~/shared/garmin/koerperdatenNachlauf";

import {
  ERSTBEFUELLUNG_AKTIVITAETEN_JE_NACHRICHT,
  ERSTBEFUELLUNG_AUFBEWAHRUNG_SEKUNDEN,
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
  starteNachladen,
  monateMitTagen,
  verarbeiteErstbefuellung,
  verschleppteTage,
} from "~~/shared/garmin/erstbefuellung";
import type {
  ErstbefuellungArchive,
  ErstbefuellungAuftrag,
  ErstbefuellungNachricht,
  MonatsOptionen,
  MonatsStand,
} from "~~/shared/garmin/erstbefuellung";

/** Fake-KV über einer Map, mit Bulk-Get wie im echten KV. */
export function fakeKv(inhalt: Record<string, string> = {}) {
  const daten = new Map(Object.entries(inhalt));
  const schreibvorgaenge: string[] = [];
  const ttls = new Map<string, number | undefined>();
  const kv = {
    async get(key: string | string[]) {
      if (Array.isArray(key)) return new Map(key.map((k) => [k, daten.get(k) ?? null]));
      return daten.get(key) ?? null;
    },
    async put(key: string, wert: string, optionen?: { expirationTtl?: number }) {
      daten.set(key, wert);
      ttls.set(key, optionen?.expirationTtl);
      schreibvorgaenge.push(key);
    },
    async delete(key: string) {
      daten.delete(key);
    },
  };
  return Object.assign(kv as unknown as KVNamespace, { daten, schreibvorgaenge, ttls });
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

describe("verschleppteTage", () => {
  it("lässt liegen, was der Cron selbst nachholt", () => {
    expect(verschleppteTage(["2026-08-05", "2026-07-26", "2026-07-23"], "2026-08-06")).toEqual([]);
  });

  it("nennt die Tage jenseits des Nachlauffensters, über das ganze Jahr", () => {
    // `fensterStart` ist hier 2026-07-23 und gehört dem Cron noch.
    expect(verschleppteTage(["2025-09-01", "2026-07-23", "2026-07-22"], "2026-08-06")).toEqual([
      "2025-09-01",
      "2026-07-22",
    ]);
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
    // Läuft ab, damit die Monats-Einträge sich nicht über Jahre ansammeln.
    expect(kv.ttls.get(erstbefuellungKey("paul"))).toBe(ERSTBEFUELLUNG_AUFBEWAHRUNG_SEKUNDEN);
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

describe("starteNachladen (Anstoß aus dem Lesepfad, Issue #113)", () => {
  const HEUTE = "2026-11-30";
  const JETZT = new Date(BEGONNEN);

  it("reiht genau die Monate der offenen Tage ein, die neuesten zuerst", async () => {
    // Im ganzen Jahr fehlen Aktivitäten — angefragt wurden aber nur Juni und August.
    const jahr = tage("2025-12-01", HEUTE);
    const kv = fakeKv();
    const queue = fakeQueue();

    const ergebnis = await starteNachladen({
      kv, queue, archive: archive(jahr), userId: "paul", heute: HEUTE, jetzt: JETZT,
      offeneTage: ["2026-06-03", "2026-06-20", "2026-08-15"],
    });

    expect(ergebnis).toBe("angestossen");
    expect(queue.gesendet.map((n) => n.monat)).toEqual(["2026-08", "2026-06"]);
    expect(JSON.parse(kv.daten.get(erstbefuellungKey("paul"))!).monate).toEqual(["2026-08", "2026-06"]);
  });

  it("stößt nichts an, solange ein Lauf läuft — der holt es mit", async () => {
    const kv = fakeKv({ [erstbefuellungKey("paul")]: JSON.stringify(AUFTRAG) });
    const queue = fakeQueue();

    const ergebnis = await starteNachladen({
      kv, queue, archive: archive(), userId: "paul", heute: HEUTE, jetzt: KURZ_DANACH,
      offeneTage: ["2026-06-03"],
    });

    expect(ergebnis).toBe("laeuft");
    expect(queue.gesendet).toEqual([]);
    expect(kv.schreibvorgaenge).toEqual([]);
  });

  it("stößt Tage jenseits des Jahresfensters nicht an", async () => {
    const kv = fakeKv();
    const queue = fakeQueue();

    const ergebnis = await starteNachladen({
      kv, queue, archive: archive(), userId: "paul", heute: HEUTE, jetzt: JETZT,
      offeneTage: ["2025-03-03"],
    });

    expect(ergebnis).toBe("nichts");
    expect(queue.gesendet).toEqual([]);
    expect(kv.schreibvorgaenge).toEqual([]);
  });

  it("startet einen gescheiterten Lauf nicht ungefragt neu", async () => {
    const kv = fakeKv({
      [erstbefuellungKey("paul")]: JSON.stringify({ begonnen: BEGONNEN, monate: ["2026-11"] }),
      [monatsKey("paul", "2026-11")]: JSON.stringify(stand({ status: "gescheitert" })),
    });
    const queue = fakeQueue();

    const ergebnis = await starteNachladen({
      kv, queue, archive: archive(), userId: "paul", heute: HEUTE, jetzt: KURZ_DANACH,
      offeneTage: ["2026-06-03"],
    });

    expect(ergebnis).toBe("nichts");
    expect(queue.gesendet).toEqual([]);
  });

  it("setzt einen abgebrochenen Lauf mit allen offenen Monaten fort, nicht nur mit denen der Frage", async () => {
    const kv = fakeKv({ [erstbefuellungKey("paul")]: JSON.stringify(AUFTRAG) });
    const queue = fakeQueue();
    const spaeter = new Date(Date.parse(BEGONNEN) + ERSTBEFUELLUNG_STILLSTAND_MS + 1);
    const jahr = tage("2025-12-01", HEUTE);
    // September und Oktober fehlen noch; gefragt wurde nur nach September.
    const a = archive(jahr, jahr.filter((d) => d < "2026-09-01" || d > "2026-10-31"));

    const ergebnis = await starteNachladen({
      kv, queue, archive: a, userId: "paul", heute: HEUTE, jetzt: spaeter, offeneTage: ["2026-09-04"],
    });

    expect(ergebnis).toBe("angestossen");
    expect(queue.gesendet.map((n) => n.monat)).toEqual(["2026-10", "2026-09"]);
  });

  it("schmal nach einem fertigen Lauf: ersetzt dessen Auftrag, ohne ihn zu verfälschen", async () => {
    const fertig: ErstbefuellungAuftrag = { begonnen: BEGONNEN, monate: ["2026-11"] };
    const kv = fakeKv({
      [erstbefuellungKey("paul")]: JSON.stringify(fertig),
      [monatsKey("paul", "2026-11")]: JSON.stringify(stand()),
    });
    const queue = fakeQueue();
    const spaeter = new Date(Date.parse(BEGONNEN) + 60_000);

    const ergebnis = await starteNachladen({
      kv, queue, archive: archive(), userId: "paul", heute: HEUTE, jetzt: spaeter, offeneTage: ["2026-06-03"],
    });

    expect(ergebnis).toBe("angestossen");
    expect(queue.gesendet.map((n) => n.monat)).toEqual(["2026-06"]);
    expect(queue.gesendet[0]!.lauf).toBe(spaeter.toISOString());
  });
});

describe("monateMitTagen", () => {
  it("nennt die Monate des Fensters, in die Tage fallen — neueste zuerst, Tage außerhalb zählen nicht", () => {
    expect(monateMitTagen(["2026-06-03", "2026-08-15", "2026-06-20", "2025-01-01"], "2026-11-30"))
      .toEqual(["2026-08", "2026-06"]);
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

  it("überspringt die Nachricht eines abgelösten Auftrags, ohne Garmin zu fragen oder zu schreiben", async () => {
    const kv = fakeKv({
      [erstbefuellungKey("paul")]: JSON.stringify({ begonnen: "2026-12-01T00:00:00.000Z", monate: ["2026-10"] }),
    });
    const { optionen } = monat({ kv });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "fertig" });
    expect(optionen.buildClient).not.toHaveBeenCalled();
    expect(kv.schreibvorgaenge).toEqual([]);
  });

  it("holt den Monat, wenn der jüngere Auftrag ihn nicht enthält (zwei schmale Aufträge)", async () => {
    // Zwei Lesezugriffe für verschiedene Monate im KV-Cachefenster: Der jüngere Auftrag
    // gehört dem September, den Oktober holt sonst niemand.
    const kv = fakeKv({
      [erstbefuellungKey("paul")]: JSON.stringify({ begonnen: "2026-12-01T00:00:00.000Z", monate: ["2026-09"] }),
    });
    const { optionen } = monat({ kv });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "fertig" });
    expect(optionen.buildClient).toHaveBeenCalled();
    expect(standVon(kv).status).toBe("fertig");
  });

  it("holt beide Monate, wenn zwei schmale Aufträge für verschiedene Monate kurz nacheinander entstehen", async () => {
    const kv = fakeKv({
      [erstbefuellungKey("paul")]: JSON.stringify({ begonnen: "2026-12-02T00:00:00.000Z", monate: ["2026-09"] }),
    });
    const oktober = monat({ kv });
    const september = monat({
      kv,
      nachricht: { ...OKTOBER, lauf: "2026-12-02T00:00:00.000Z", monat: "2026-09", start: "2026-09-01", end: "2026-09-30" },
    });

    expect(await holeErstbefuellungsMonat(oktober.optionen)).toEqual({ art: "fertig" });
    expect(await holeErstbefuellungsMonat(september.optionen)).toEqual({ art: "fertig" });

    expect(standVon(kv, "2026-10").status).toBe("fertig");
    expect(standVon(kv, "2026-09")).toMatchObject({ status: "fertig", lauf: "2026-12-02T00:00:00.000Z" });
    expect(oktober.a.upserts).toHaveLength(31);
    expect(september.a.upserts).toHaveLength(30);
  });

  it("schließt einen Monat ab, dessen FIT bei Garmin nicht (mehr) existiert (404)", async () => {
    const quelle = garminAttrappe([LAUF_OKT]);
    quelle.getAktivitaetFit.mockRejectedValue(new GarminAbrufFehler(404, "/download-service/files/activity/7001"));
    const { optionen, kv, a } = monat({ buildClient: vi.fn(async () => quelle as unknown as GarminClient) });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "fertig" });
    expect(standVon(kv)).toMatchObject({ status: "fertig", importiert: 1 });
    expect(a.aktivitaeten.zeilen.get(7001)).toMatchObject({ laps: [] });
    expect(a.aktivitaeten.tage.size).toBe(31);
  });

  it("bearbeitet eine Nachricht, deren Auftrag im KV noch nicht zu sehen ist", async () => {
    // Eingereiht wird vor dem Schreiben des Auftrags, und KV ist eventually consistent.
    const kv = fakeKv({ [erstbefuellungKey("paul")]: JSON.stringify({ begonnen: "2026-01-01T00:00:00.000Z", monate: [] }) });
    const { optionen } = monat({ kv });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "fertig" });
    expect(standVon(kv).status).toBe("fertig");
  });

  it("zählt Aktivitäten, die vor einem 429 geschrieben wurden", async () => {
    const zweiter = { ...AKTIVITAET_LAUF, activityId: 7002, startTimeLocal: "2026-10-20 08:00:00" };
    const quelle = garminAttrappe([zweiter, LAUF_OKT]);
    quelle.getAktivitaetFit
      .mockImplementationOnce(quelle.getAktivitaetFit.getMockImplementation()!)
      .mockRejectedValueOnce(new GarminAbrufFehler(429, "/download-service"));
    const { optionen, kv } = monat({ buildClient: vi.fn(async () => quelle as unknown as GarminClient) });

    expect(await holeErstbefuellungsMonat(optionen)).toMatchObject({ art: "wiederholen" });
    expect(standVon(kv)).toMatchObject({ status: "wartet", importiert: 1, geschrieben: 31 });
  });

  it("überschreibt nie den Monats-Stand eines jüngeren Laufs", async () => {
    // Zwei Aufträge im Konsistenzfenster des KV: Die Nachricht des älteren kommt erst,
    // nachdem der jüngere den Monat abgeschlossen hat.
    const kv = fakeKv({
      [monatsKey("paul", "2026-10")]: JSON.stringify(stand({ lauf: "2026-12-01T00:00:00.000Z" })),
    });
    const { optionen } = monat({ kv });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "fertig" });
    expect(optionen.buildClient).not.toHaveBeenCalled();
    expect(kv.schreibvorgaenge).toEqual([]);
  });

  it("holt die Aktivitäten auch, wenn die Körperdaten des Monats scheitern", async () => {
    const fetchLive = vi.fn(async () => {
      throw new GarminAbrufFehler(503, "/usersummary-service");
    });
    const { optionen, a, kv } = monat({ fetchLive });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "wiederholen", pauseSekunden: 60 });
    expect([...a.aktivitaeten.zeilen.keys()]).toEqual([7001]);
    expect(standVon(kv)).toMatchObject({ status: "wartet", importiert: 1, geschrieben: 0 });
  });

  it("fragt bei einem 429 der Körperdaten nicht noch nach den Aktivitäten", async () => {
    const fetchLive = vi.fn(async () => {
      throw new GarminAbrufFehler(429, "/usersummary-service");
    });
    const { optionen, quelle } = monat({ fetchLive });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "wiederholen", pauseSekunden: 60 });
    expect(quelle.sucheAktivitaeten).not.toHaveBeenCalled();
  });

  it("setzt fort statt einen Versuch zu verbrauchen, solange eine Nachricht vorankommt", async () => {
    const viele = Array.from({ length: ERSTBEFUELLUNG_AKTIVITAETEN_JE_NACHRICHT + 2 }, (_, i) => ({
      ...AKTIVITAET_LAUF,
      activityId: 9000 + i,
      startTimeLocal: `${addDays("2026-10-31", -(i % 31))} 08:00:00`,
    }));
    // Die neueste lässt sich nie herunterladen.
    const quelle = garminAttrappe(viele, [9000]);
    const { optionen } = monat({ buildClient: vi.fn(async () => quelle as unknown as GarminClient) });

    expect(await holeErstbefuellungsMonat(optionen)).toEqual({ art: "weiter" });
    // Erst die Nachricht, die nichts Neues mehr schafft, zählt als Fehlversuch.
    expect(await holeErstbefuellungsMonat(optionen)).toMatchObject({ art: "wiederholen" });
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

describe("verarbeiteErstbefuellung", () => {
  const OKTOBER: ErstbefuellungNachricht = {
    userId: "paul",
    lauf: BEGONNEN,
    monat: "2026-10",
    start: "2026-10-01",
    end: "2026-10-31",
  };

  function nachricht(body: unknown, attempts = 1) {
    return { body, attempts, id: "m1", timestamp: new Date(), ack: vi.fn(), retry: vi.fn() };
  }

  function batch(...messages: ReturnType<typeof nachricht>[]) {
    return { messages, queue: "athlete-staging-erstbefuellung", ackAll: vi.fn(), retryAll: vi.fn() } as unknown as
      MessageBatch<ErstbefuellungNachricht> & { messages: ReturnType<typeof nachricht>[] };
  }

  const stille = { log: () => {}, logFehler: () => {} };

  it("setzt jedes Ergebnis in ack, retry oder eine Folgenachricht um", async () => {
    const queue = fakeQueue();
    const ergebnisse = [
      { art: "fertig" },
      { art: "gescheitert" },
      { art: "wiederholen", pauseSekunden: 240 },
      { art: "weiter" },
    ] as const;
    let i = 0;
    const hole = vi.fn(async (_o: MonatsOptionen) => ergebnisse[i++]!);
    const b = batch(nachricht(OKTOBER), nachricht(OKTOBER), nachricht(OKTOBER, 3), nachricht(OKTOBER));

    await verarbeiteErstbefuellung(b, { kv: fakeKv(), queue, archive: archive(), holeMonat: hole, ...stille });

    const [fertig, gescheitert, wiederholen, weiter] = b.messages;
    expect(fertig!.ack).toHaveBeenCalled();
    expect(gescheitert!.ack).toHaveBeenCalled();
    expect(wiederholen!.retry).toHaveBeenCalledWith({ delaySeconds: 240 });
    expect(weiter!.ack).toHaveBeenCalled();
    expect(queue.gesendet).toEqual([OKTOBER]);
    expect(hole.mock.calls[2]![0]).toMatchObject({ nachricht: OKTOBER, versuch: 3 });
  });

  it("wiederholt mit Pause, wenn KV oder D1 versagen", async () => {
    const hole = vi.fn(async () => {
      throw new Error("D1 nicht erreichbar");
    });
    const b = batch(nachricht(OKTOBER, 2));

    await verarbeiteErstbefuellung(b, { kv: fakeKv(), queue: fakeQueue(), archive: archive(), holeMonat: hole, ...stille });

    expect(b.messages[0]!.retry).toHaveBeenCalledWith({ delaySeconds: 120 });
  });

  it("verwirft eine Nachricht, die keinen Monat beschreibt", async () => {
    const hole = vi.fn();
    const b = batch(nachricht({ userId: "paul" }));

    await verarbeiteErstbefuellung(b, { kv: fakeKv(), queue: fakeQueue(), archive: archive(), holeMonat: hole, ...stille });

    expect(hole).not.toHaveBeenCalled();
    expect(b.messages[0]!.ack).toHaveBeenCalled();
  });
});
