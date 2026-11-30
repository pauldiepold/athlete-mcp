import { describe, it, expect, vi } from "vitest";

import type { Koerperdaten } from "./formatKoerperdaten.js";
import type { GarminClient } from "./garminClient.js";
import { GarminKeyFehlt } from "./garminZugang.js";
import { addDays } from "./koerperdatenNachlauf.js";
import {
  ERSTBEFUELLUNG_AKTIVITAETEN,
  ERSTBEFUELLUNG_FENSTER_TAGE,
  ERSTBEFUELLUNG_SCHREIBABSTAND_MS,
  erstbefuellungKey,
  erstbefuellungStart,
  erstzubefuellendeTage,
  fuehreErstbefuellungAus,
  leseErstbefuellung,
  offeneAktivitaetsTage,
  offeneErstbefuellungsTage,
  reserviereErstbefuellung,
  verschleppteTage,
} from "./koerperdatenErstbefuellung.js";
import type { ErstbefuellungOptions } from "./koerperdatenErstbefuellung.js";
import type { KoerperdatenStore } from "./koerperdatenReadThrough.js";
import { fehlerKey } from "../verbindungen.js";
import { garminAttrappe, speicherArchiv } from "./fixtures/aktivitaetAttrappen.js";
import { AKTIVITAET_LAUF } from "./fixtures/personalApiAntworten.js";

/** Fake-KV über einer Map — mehr braucht die Erstbefüllung nicht (kein `list`). */
function fakeKv(inhalt: Record<string, string> = {}) {
  const daten = new Map(Object.entries(inhalt));
  const ttls = new Map<string, number | undefined>();
  const kv = {
    async get(key: string) {
      return daten.get(key) ?? null;
    },
    async put(key: string, wert: string, opts?: { expirationTtl?: number }) {
      daten.set(key, wert);
      ttls.set(key, opts?.expirationTtl);
    },
    async delete(key: string) {
      daten.delete(key);
      ttls.delete(key);
    },
  };
  return Object.assign(kv as unknown as KVNamespace, { daten, ttls });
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

/** Der Live-Pfad im Test: dicht jeder Tag des angefragten Zeitraums. */
async function zeitraum(_c: GarminClient, start: string, end: string) {
  const tage: Koerperdaten[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) tage.push(tag(d));
  return tage;
}

/** Archiv über einer Liste, das mitschreibt, was upsertet wurde. */
function fakeArchiv(vorhanden: Koerperdaten[] = []) {
  const geschrieben: string[] = [];
  const archiv: KoerperdatenStore = {
    async readRange(_userId, start, end) {
      return vorhanden.filter((d) => d.date >= start && d.date <= end);
    },
    async upsert(_userId, date) {
      geschrieben.push(date);
    },
  };
  return { archiv, geschrieben };
}

const client = {} as GarminClient;
const stilleLogs = { log: () => {}, logFehler: () => {} };

/**
 * Gemeinsame Test-Verdrahtung: nie echtes Garmin, nie echte Pausen. `warte` ist auch
 * dann überschrieben, wenn `pauseMs` schon 0 ist — der Abstand vor dem
 * Abschluss-Schreiben geht nicht über `pauseMs` und schliefe sonst in jedem Testlauf
 * echte Sekunden.
 */
function optionen(over: Partial<ErstbefuellungOptions> = {}) {
  return {
    userId: "paul",
    heute: "2026-08-06",
    buildClient: async () => client,
    fetchLive: zeitraum,
    pauseMs: 0,
    warte: async () => {},
    ...stilleLogs,
    ...over,
  } as ErstbefuellungOptions;
}

/**
 * Reservieren und ausführen — derselbe Zweischritt, den der Web-Adapter geht
 * (`server/utils/erstbefuellung.ts`), nur ohne Hintergrund. Ein bequemer Einzelaufruf
 * im Produktivcode wäre ein zweiter Weg, den nur diese Datei je nimmt.
 */
async function laufe(opts: ErstbefuellungOptions) {
  const { reserviert, lauf } = await reserviereErstbefuellung(opts.kv, opts.userId);
  if (!reserviert) return { gestartet: false, lauf };

  return {
    gestartet: true,
    lauf: await fuehreErstbefuellungAus({ ...opts, begonnen: lauf.begonnen }),
  };
}

describe("erstzubefuellendeTage", () => {
  it("holt das ganze Fenster inklusive heute, wenn das Archiv leer ist", () => {
    const tage = erstzubefuellendeTage({ vorhanden: [], heute: "2026-08-06" });

    expect(tage).toHaveLength(ERSTBEFUELLUNG_FENSTER_TAGE);
    expect(tage[0]).toBe("2026-07-08");
    expect(tage.at(-1)).toBe("2026-08-06");
    expect(erstbefuellungStart("2026-08-06")).toBe("2026-07-08");
  });

  it("lässt bereits archivierte Tage aus — auch heute", () => {
    const tage = erstzubefuellendeTage({
      vorhanden: [tag("2026-07-08"), tag("2026-08-01"), tag("2026-08-06")],
      heute: "2026-08-06",
    });

    expect(tage).toHaveLength(ERSTBEFUELLUNG_FENSTER_TAGE - 3);
    expect(tage).not.toContain("2026-07-08");
    expect(tage).not.toContain("2026-08-01");
    expect(tage).not.toContain("2026-08-06");
  });

  it("ignoriert Zeilen außerhalb des Fensters", () => {
    const tage = erstzubefuellendeTage({
      vorhanden: [tag("2026-07-07"), tag("2026-08-07")],
      heute: "2026-08-06",
    });

    expect(tage).toHaveLength(ERSTBEFUELLUNG_FENSTER_TAGE);
  });
});

describe("Erstbefüllungs-Lauf", () => {
  it("holt alle offenen Tage sequentiell und meldet die Verbindung als tragfähig", async () => {
    const kv = fakeKv({ [fehlerKey("paul", "garmin")]: '{"meldung":"alt","seit":"x"}' });
    const { archiv, geschrieben } = fakeArchiv();

    const { gestartet, lauf } = await laufe(
      optionen({ kv, archiv }),
    );

    expect(gestartet).toBe(true);
    expect(geschrieben).toHaveLength(ERSTBEFUELLUNG_FENSTER_TAGE);
    expect(geschrieben).toEqual([...geschrieben].sort());
    expect(lauf).toMatchObject({
      status: "fertig",
      offen: ERSTBEFUELLUNG_FENSTER_TAGE,
      geschrieben: ERSTBEFUELLUNG_FENSTER_TAGE,
      gescheitert: 0,
    });
    // Ein geschriebener Tag beweist, dass die Verbindung trägt.
    expect(kv.daten.has(fehlerKey("paul", "garmin"))).toBe(false);
  });

  it("pausiert nicht, wenn die 30 Tage in ein Stück passen", async () => {
    const kv = fakeKv();
    const { archiv } = fakeArchiv();
    const pausen: number[] = [];

    await laufe(
      optionen({
        kv,
        archiv,
        pauseMs: 1000,
        warte: async (ms: number) => {
          pausen.push(ms);
        },
      }),
    );

    // Ein Stück, also keine Pause dazwischen — nur am Ende der Abstand zum
    // Reservierungs-Schreiben. Die Pause zwischen Stücken prüft der Hol-Lauf.
    expect(pausen).toHaveLength(1);
    expect(pausen[0]).toBeLessThanOrEqual(ERSTBEFUELLUNG_SCHREIBABSTAND_MS);
  });

  it("wartet vor dem Abschluss, damit KV den zweiten Schreibvorgang annimmt", async () => {
    const kv = fakeKv();
    // Alles schon da: Der Lauf ist in Millisekunden durch, und ohne den Abstand fielen
    // „läuft" und „fertig" in dieselbe Sekunde auf denselben Schlüssel — der zweite
    // ginge verloren und die Startseite bliebe im Ladehinweis stehen.
    const { archiv } = fakeArchiv(
      erstzubefuellendeTage({ vorhanden: [], heute: "2026-08-06" }).map(tag),
    );
    const pausen: number[] = [];

    const { lauf } = await laufe(
      optionen({
        kv,
        archiv,
        warte: async (ms: number) => {
          pausen.push(ms);
        },
      }),
    );

    expect(lauf.status).toBe("fertig");
    expect(pausen).toHaveLength(1);
    expect(pausen[0]).toBeGreaterThan(0);
    expect(pausen[0]).toBeLessThanOrEqual(ERSTBEFUELLUNG_SCHREIBABSTAND_MS);
    expect((await leseErstbefuellung(kv, "paul"))?.status).toBe("fertig");
  });

  it("wartet auch, wenn der Lauf schon am Client-Aufbau scheitert", async () => {
    const kv = fakeKv();
    const { archiv } = fakeArchiv();
    const pausen: number[] = [];

    const { lauf } = await laufe(
      optionen({
        kv,
        archiv,
        buildClient: async () => {
          throw new Error("Archiv nicht lesbar");
        },
        warte: async (ms: number) => {
          pausen.push(ms);
        },
      }),
    );

    expect(lauf.status).toBe("gescheitert");
    expect(pausen).toHaveLength(1);
    expect((await leseErstbefuellung(kv, "paul"))?.status).toBe("gescheitert");
  });

  it("ruft archivierte Tage nicht erneut ab", async () => {
    const kv = fakeKv();
    const { archiv, geschrieben } = fakeArchiv([
      tag("2026-08-05"),
      tag("2026-08-06"),
    ]);

    const { lauf } = await laufe(optionen({ kv, archiv }));

    expect(geschrieben).not.toContain("2026-08-05");
    expect(geschrieben).not.toContain("2026-08-06");
    expect(lauf.offen).toBe(ERSTBEFUELLUNG_FENSTER_TAGE - 2);
  });

  it("hinterlässt einen laufenden Zustand, solange geholt wird", async () => {
    const kv = fakeKv();
    const { archiv } = fakeArchiv();
    const gesehen: (string | undefined)[] = [];

    await laufe(
      optionen({
        kv,
        archiv,
        fetchLive: async (c: GarminClient, start: string, end: string) => {
          gesehen.push((await leseErstbefuellung(kv, "paul"))?.status);
          return zeitraum(c, start, end);
        },
      }),
    );

    expect(gesehen.every((s) => s === "laeuft")).toBe(true);
    // Der laufende Zustand läuft von selbst ab, der fertige bleibt stehen.
    expect(kv.ttls.get(erstbefuellungKey("paul"))).toBeUndefined();
    expect((await leseErstbefuellung(kv, "paul"))?.status).toBe("fertig");
  });

  it("startet nicht parallel zu einem laufenden Lauf", async () => {
    const kv = fakeKv();
    const { archiv, geschrieben } = fakeArchiv();
    const zweites: Awaited<ReturnType<typeof laufe>>[] = [];

    await laufe(
      optionen({
        kv,
        archiv,
        fetchLive: async (c: GarminClient, start: string, end: string) => {
          if (!zweites.length) {
            zweites.push(await laufe(optionen({ kv, archiv })));
          }
          return zeitraum(c, start, end);
        },
      }),
    );

    expect(zweites[0]?.gestartet).toBe(false);
    expect(zweites[0]?.lauf.status).toBe("laeuft");
    // Nur der erste Lauf hat geschrieben.
    expect(geschrieben).toHaveLength(ERSTBEFUELLUNG_FENSTER_TAGE);
  });

  it("startet nach einem beendeten Lauf wieder", async () => {
    const kv = fakeKv();
    const { archiv } = fakeArchiv();

    await laufe(optionen({ kv, archiv }));
    const zweiter = await laufe(optionen({ kv, archiv }));

    expect(zweiter.gestartet).toBe(true);
  });

  it("holt die 30 Tage in einem einzigen Abruf", async () => {
    const kv = fakeKv();
    const { archiv, geschrieben } = fakeArchiv();
    const fetchLive = vi.fn(zeitraum);

    const { lauf } = await laufe(optionen({ kv, archiv, fetchLive }));

    expect(fetchLive).toHaveBeenCalledTimes(1);
    expect(fetchLive).toHaveBeenCalledWith(client, "2026-07-08", "2026-08-06");
    expect(lauf).toMatchObject({ status: "fertig", geschrieben: ERSTBEFUELLUNG_FENSTER_TAGE });
    expect(geschrieben).toHaveLength(ERSTBEFUELLUNG_FENSTER_TAGE);
  });

  it("setzt den Fehler-Marker, wenn kein einziger Tag durchkommt", async () => {
    const kv = fakeKv();
    const { archiv } = fakeArchiv();

    const { lauf } = await laufe(
      optionen({
        kv,
        archiv,
        fetchLive: async () => {
          throw new Error("429");
        },
      }),
    );

    expect(lauf).toMatchObject({ status: "gescheitert", geschrieben: 0 });
    const marker = JSON.parse(kv.daten.get(fehlerKey("paul", "garmin"))!);
    expect(marker.meldung).toContain("Garmin");
    expect(marker.meldung).not.toContain("429");
  });

  it("setzt ohne gültigen Key keinen Marker — die Oberfläche weiß das schon", async () => {
    const kv = fakeKv();
    const { archiv } = fakeArchiv();

    const { lauf } = await laufe(
      optionen({
        kv,
        archiv,
        buildClient: async () => {
          throw new GarminKeyFehlt("paul");
        },
      }),
    );

    expect(lauf.status).toBe("gescheitert");
    expect(kv.daten.has(fehlerKey("paul", "garmin"))).toBe(false);
  });

  it("überlebt einen Abbruch vor dem ersten Tag und lässt sich danach wiederholen", async () => {
    const kv = fakeKv();
    const { archiv } = fakeArchiv();

    const { lauf } = await laufe(
      optionen({
        kv,
        archiv,
        buildClient: async () => {
          throw new Error("Archiv nicht lesbar");
        },
      }),
    );

    expect(lauf.status).toBe("gescheitert");
    expect(kv.daten.has(fehlerKey("paul", "garmin"))).toBe(true);
    // Die Sperre ist wieder offen — der Knopf funktioniert.
    expect((await laufe(optionen({ kv, archiv }))).gestartet).toBe(
      true,
    );
  });

  it("meldet nichts über die Verbindung, wenn gar nichts offen war", async () => {
    const kv = fakeKv({ [fehlerKey("paul", "garmin")]: '{"meldung":"alt","seit":"x"}' });
    const vorhanden = erstzubefuellendeTage({
      vorhanden: [],
      heute: "2026-08-06",
    }).map(tag);
    const { archiv, geschrieben } = fakeArchiv(vorhanden);

    const { lauf } = await laufe(optionen({ kv, archiv }));

    expect(lauf).toMatchObject({ status: "fertig", offen: 0, geschrieben: 0 });
    expect(geschrieben).toHaveLength(0);
    // Ein Lauf ohne Abruf sagt über die Verbindung nichts — der Marker bleibt.
    expect(kv.daten.has(fehlerKey("paul", "garmin"))).toBe(true);
  });
});

describe("offeneErstbefuellungsTage", () => {
  it("liefert leer, wenn das Fenster vollständig im Archiv steht", async () => {
    const { archiv } = fakeArchiv(
      erstzubefuellendeTage({ vorhanden: [], heute: "2026-08-06" }).map(tag),
    );

    expect(await offeneErstbefuellungsTage(archiv, "paul", "2026-08-06")).toEqual([]);
  });

  it("liefert die Lücken des Fensters", async () => {
    const { archiv } = fakeArchiv([tag("2026-08-05"), tag("2026-08-06")]);

    const offen = await offeneErstbefuellungsTage(archiv, "paul", "2026-08-06");

    expect(offen).toHaveLength(ERSTBEFUELLUNG_FENSTER_TAGE - 2);
    expect(offen).not.toContain("2026-08-06");
  });
});

describe("verschleppteTage", () => {
  it("lässt liegen, was der Cron selbst nachholt", () => {
    // Alles innerhalb des Nachlauffensters: Der nächtliche Lauf prüft diese Tage
    // ohnehin bei jedem Durchgang.
    expect(
      verschleppteTage(["2026-08-05", "2026-07-26", "2026-07-23"], "2026-08-06"),
    ).toEqual([]);
  });

  it("nennt die Tage jenseits des Nachlauffensters", () => {
    // `fensterStart` ist hier 2026-07-23 und gehört dem Cron noch; 2026-07-22 ist der
    // erste Tag, an den nur noch der Knopf des Athleten herankommt.
    expect(
      verschleppteTage(["2026-07-23", "2026-07-22", "2026-07-10"], "2026-08-06"),
    ).toEqual(["2026-07-22", "2026-07-10"]);
  });
});

describe("leseErstbefuellung", () => {
  it("liefert null ohne Eintrag und bei unlesbarem Eintrag", async () => {
    expect(await leseErstbefuellung(fakeKv(), "paul")).toBeNull();
    expect(
      await leseErstbefuellung(fakeKv({ [erstbefuellungKey("paul")]: "{" }), "paul"),
    ).toBeNull();
  });
});

describe("Erstbefüllung: Aktivitäten", () => {
  const LAUF = { ...AKTIVITAET_LAUF, activityId: 4001, startTimeLocal: "2026-08-01 08:00:00" };

  it("nimmt die Aktivitäten der 30 Tage mit, heute eingeschlossen", async () => {
    const quelle = garminAttrappe([LAUF]);
    const aktivitaeten = speicherArchiv();

    const { lauf } = await laufe(
      optionen({
        kv: fakeKv(),
        archiv: fakeArchiv().archiv,
        aktivitaeten,
        buildClient: async () => quelle as unknown as GarminClient,
      }),
    );

    expect(lauf.status).toBe("fertig");
    expect(quelle.sucheAktivitaeten).toHaveBeenCalledWith("2026-07-08", "2026-08-06");
    expect([...aktivitaeten.zeilen.keys()]).toEqual([4001]);
  });

  it("holt Aktivitäten auch dann, wenn alle Körperdaten-Tage schon da sind", async () => {
    const quelle = garminAttrappe([LAUF]);
    const vorhanden = [];
    for (let d = "2026-07-08"; d <= "2026-08-06"; d = addDays(d, 1)) vorhanden.push(tag(d));
    const aktivitaeten = speicherArchiv();

    await laufe(
      optionen({
        kv: fakeKv(),
        archiv: fakeArchiv(vorhanden).archiv,
        aktivitaeten,
        buildClient: async () => quelle as unknown as GarminClient,
      }),
    );

    expect(aktivitaeten.zeilen.has(4001)).toBe(true);
  });

  it("meldet den Lauf nicht als gescheitert, wenn nur die Aktivitäten scheitern", async () => {
    const quelle = garminAttrappe([]);
    quelle.sucheAktivitaeten.mockRejectedValue(new Error("HTTP 503"));

    const { lauf } = await laufe(
      optionen({
        kv: fakeKv(),
        archiv: fakeArchiv().archiv,
        aktivitaeten: speicherArchiv(),
        buildClient: async () => quelle as unknown as GarminClient,
      }),
    );

    expect(lauf.status).toBe("fertig");
  });

  it("meldet die Körperdaten fertig, bevor der Aktivitäts-Teil beginnt", async () => {
    // Issue #81: Endet der Hintergrundlauf mitten in den Aktivitäten, soll die
    // Startseite nicht 15 Minuten lang „lädt gerade" über fertigen Körperdaten zeigen.
    const kv = fakeKv();
    const quelle = garminAttrappe([LAUF]);
    let zustandBeiSuche: string | undefined;
    quelle.sucheAktivitaeten.mockImplementation(async () => {
      zustandBeiSuche = (await leseErstbefuellung(kv, "paul"))?.status;
      return [LAUF];
    });

    await laufe(
      optionen({
        kv,
        archiv: fakeArchiv().archiv,
        aktivitaeten: speicherArchiv(),
        buildClient: async () => quelle as unknown as GarminClient,
      }),
    );

    expect(zustandBeiSuche).toBe("fertig");
  });

  it("lädt höchstens ERSTBEFUELLUNG_AKTIVITAETEN Aktivitäten herunter, die neuesten zuerst", async () => {
    const viele = Array.from({ length: ERSTBEFUELLUNG_AKTIVITAETEN + 5 }, (_, i) => ({
      ...AKTIVITAET_LAUF,
      activityId: 5000 + i,
      // Neueste zuerst wie bei Garmin: i = 0 ist heute.
      startTimeLocal: `${addDays("2026-08-06", -i)} 08:00:00`,
    }));
    const quelle = garminAttrappe(viele);
    const aktivitaeten = speicherArchiv();

    await laufe(
      optionen({
        kv: fakeKv(),
        archiv: fakeArchiv().archiv,
        aktivitaeten,
        buildClient: async () => quelle as unknown as GarminClient,
      }),
    );

    expect(quelle.getAktivitaetFit).toHaveBeenCalledTimes(ERSTBEFUELLUNG_AKTIVITAETEN);
    expect(aktivitaeten.zeilen.has(5000)).toBe(true);
    // Der älteste bleibt offen — den holen Read-Through und Cron.
    expect(aktivitaeten.tage.has(addDays("2026-08-06", -(ERSTBEFUELLUNG_AKTIVITAETEN + 4)))).toBe(false);
  });
});

describe("offeneAktivitaetsTage", () => {
  it("nennt die noch nicht abgefragten Tage des 30-Tage-Fensters", async () => {
    const aktivitaeten = speicherArchiv();
    for (let d = "2026-07-08"; d <= "2026-08-04"; d = addDays(d, 1)) aktivitaeten.tage.add(d);

    expect(await offeneAktivitaetsTage(aktivitaeten, "paul", "2026-08-06")).toEqual([
      "2026-08-05",
      "2026-08-06",
    ]);
  });
});
