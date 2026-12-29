import { describe, it, expect, vi } from "vitest";

import { laufeKoerperdatenCron, listGarminUsers } from "~~/shared/garmin/koerperdatenCron";
import type { KoerperdatenStore } from "~~/shared/garmin/koerperdatenReadThrough";
import type { Koerperdaten } from "~~/shared/garmin/formatKoerperdaten";
import type { GarminClient } from "~~/shared/garmin/garminClient";
import { GARMIN_KEY_ABGELEHNT, GarminKeyFehlt, GarminKeyUngueltig } from "~~/shared/garmin/garminZugang";
import { addDays } from "~~/shared/garmin/koerperdatenNachlauf";
import { garminAttrappe, speicherArchiv } from "../../../helpers/garmin/aktivitaetAttrappen";
import { AKTIVITAET_LAUF } from "../../../helpers/garmin/personalApiAntworten";

/**
 * Fake-KV mit `list({ prefix, cursor })`. `seitengroesse` erzwingt Pagination —
 * der Cron muss über alle Seiten laufen, sonst fielen bei wachsender Athletenzahl
 * still einzelne aus dem Lauf.
 *
 * Seit Issue #44 schreibt der Cron auch: Er setzt und löscht den Fehler-Marker der
 * Garmin-Verbindung. `geschrieben` hält fest, was dabei herauskommt.
 */
function fakeKv(keys: string[], seitengroesse = 1000) {
  const alle = new Set(keys);
  const geschrieben = new Map<string, string>();
  const kv = {
    async get(key: string) {
      return geschrieben.get(key) ?? null;
    },
    async put(key: string, wert: string) {
      alle.add(key);
      geschrieben.set(key, wert);
    },
    async delete(key: string) {
      alle.delete(key);
      geschrieben.delete(key);
    },
    async list({ prefix = "", cursor }: { prefix?: string; cursor?: string } = {}) {
      const passend = [...alle].filter((name) => name.startsWith(prefix)).sort();
      const ab = cursor ? Number(cursor) : 0;
      const seite = passend.slice(ab, ab + seitengroesse);
      const bis = ab + seite.length;
      return {
        keys: seite.map((name) => ({ name })),
        list_complete: bis >= passend.length,
        cursor: String(bis),
      };
    },
  };
  return Object.assign(kv as unknown as KVNamespace, { geschrieben });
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

/** Archiv über einer Map, das mitschreibt, was der Cron upsertet. */
function fakeArchiv(vorhanden: Record<string, Koerperdaten[]> = {}) {
  const geschrieben: { userId: string; date: string }[] = [];
  const archiv: KoerperdatenStore = {
    async readRange(userId, start, end) {
      return (vorhanden[userId] ?? []).filter(
        (d) => d.date >= start && d.date <= end,
      );
    },
    async upsert(userId, date) {
      geschrieben.push({ userId, date });
    },
  };
  return { archiv, geschrieben };
}

const client = {} as GarminClient;
const stilleLogs = { log: () => {}, logFehler: () => {} };

describe("listGarminUsers", () => {
  it("findet die Athleten mit Garmin-Bündel und ignoriert andere Kontext-Keys", async () => {
    const kv = fakeKv([
      "user:paul:garmin",
      "user:paul:garmin:fehler",
      "user:paul:finalsurge",
      "user:jonas:garmin",
      "user:lena:finalsurge",
      "google:1234567890",
    ]);

    expect(await listGarminUsers(kv)).toEqual(["jonas", "paul"]);
  });

  it("läuft über alle KV-Seiten hinweg", async () => {
    const kv = fakeKv(
      ["user:a:garmin", "user:b:garmin", "user:c:garmin"],
      1, // eine Seite pro Aufruf
    );

    expect(await listGarminUsers(kv)).toEqual(["a", "b", "c"]);
  });
});

describe("laufeKoerperdatenCron", () => {
  it("holt die offenen Tage und schreibt sie ins Archiv", async () => {
    // Das Fenster ist 14 Tage; alles bis auf gestern ist archiviert und gefüllt.
    const heute = "2026-03-15";
    const vorhandeneTage = Array.from({ length: 14 }, (_, i) => {
      const d = new Date("2026-03-15T00:00:00Z");
      d.setUTCDate(d.getUTCDate() - 14 + i);
      return { ...tag(d.toISOString().slice(0, 10)), stress: { avg: 30, max: 70 } };
    });
    const { archiv, geschrieben } = fakeArchiv({ paul: vorhandeneTage });

    const bilanzen = await laufeKoerperdatenCron({
      kv: fakeKv(["user:paul:garmin"]),
      archiv,
      heute,
      buildClient: async () => client,
      fetchLive: zeitraum,
      ...stilleLogs,
    });

    // Gestern wird immer geholt (Garmin legt über den Tag nach), sonst nichts.
    expect(geschrieben).toEqual([{ userId: "paul", date: "2026-03-14" }]);
    expect(bilanzen).toEqual([
      { userId: "paul", offen: 1, geschrieben: 1, gescheitert: [] },
    ]);
  });

  it("holt das ganze Nachlauffenster in einem Abruf", async () => {
    const { archiv, geschrieben } = fakeArchiv();
    const fetchLive = vi.fn(zeitraum);

    const bilanzen = await laufeKoerperdatenCron({
      kv: fakeKv(["user:paul:garmin"]),
      archiv,
      heute: "2026-03-15",
      buildClient: async () => client,
      fetchLive,
      ...stilleLogs,
    });

    // Leeres Archiv → alle 14 Tage des Fensters sind offen, ein Abruf deckt sie ab.
    expect(fetchLive).toHaveBeenCalledTimes(1);
    expect(fetchLive).toHaveBeenCalledWith(client, "2026-03-01", "2026-03-14");
    expect(bilanzen[0]).toEqual({ userId: "paul", offen: 14, geschrieben: 14, gescheitert: [] });
    expect(geschrieben).toHaveLength(14);
  });

  it("lässt einen gescheiterten Athleten die übrigen nicht blockieren", async () => {
    const { archiv, geschrieben } = fakeArchiv();

    const bilanzen = await laufeKoerperdatenCron({
      kv: fakeKv(["user:paul:garmin", "user:jonas:garmin"]),
      archiv,
      heute: "2026-03-15",
      // jonas' Archiv ist nicht lesbar — der Client entsteht gar nicht erst.
      buildClient: async (_kv, userId) => {
        if (userId === "jonas") throw new Error("Archiv kaputt");
        return client;
      },
      fetchLive: zeitraum,
      ...stilleLogs,
    });

    expect(bilanzen).toEqual([
      {
        userId: "jonas",
        offen: 0,
        geschrieben: 0,
        gescheitert: [],
        fehler: "Archiv kaputt",
      },
      { userId: "paul", offen: 14, geschrieben: 14, gescheitert: [] },
    ]);
    expect(geschrieben.every((g) => g.userId === "paul")).toBe(true);
  });

  it("meldet pro Athlet genau eine Bilanzzeile im Log", async () => {
    const log = vi.fn();
    const { archiv } = fakeArchiv();

    await laufeKoerperdatenCron({
      kv: fakeKv(["user:paul:garmin", "user:jonas:garmin"]),
      archiv,
      heute: "2026-03-15",
      buildClient: async () => client,
      fetchLive: zeitraum,
      log,
      logFehler: () => {},
    });

    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(
      "Cron Körperdaten paul: 14 offen, 14 geschrieben, 0 gescheitert",
    );
  });

  it("tut nichts, wenn kein Athlet ein Garmin-Bündel hat", async () => {
    const { archiv, geschrieben } = fakeArchiv();

    const bilanzen = await laufeKoerperdatenCron({
      kv: fakeKv(["user:lena:finalsurge"]),
      archiv,
      heute: "2026-03-15",
      buildClient: async () => {
        throw new Error("darf nicht aufgerufen werden");
      },
      fetchLive: zeitraum,
      ...stilleLogs,
    });

    expect(bilanzen).toEqual([]);
    expect(geschrieben).toEqual([]);
  });
});

/**
 * Der Cron als Beobachter der Garmin-Verbindung (Issue #44). Er ruft jeden Morgen
 * wirklich an — ein Athlet, der wochenlang nichts abfragt, erführe sonst nie, dass
 * sein Archiv still nicht mehr wächst.
 */
describe("laufeKoerperdatenCron und der Fehler-Marker", () => {
  const MARKER = "user:paul:garmin:fehler";

  it("setzt den Marker, wenn der Athlet vor dem ersten Tag scheitert", async () => {
    const kv = fakeKv(["user:paul:garmin"]);
    const { archiv } = fakeArchiv();

    await laufeKoerperdatenCron({
      kv,
      archiv,
      heute: "2026-03-15",
      buildClient: async () => {
        throw new Error("D1 nicht erreichbar: user:paul");
      },
      fetchLive: zeitraum,
      ...stilleLogs,
    });

    const marker = JSON.parse(kv.geschrieben.get(MARKER)!);
    expect(marker.meldung).toContain("Garmin");
    // Was der Athlet liest, nennt keine Innereien — auch nicht die des Fehlers.
    expect(marker.meldung).not.toContain("user:paul");
  });

  it("überspringt einen Athleten ohne gültigen Key still — ohne Marker", async () => {
    // Ein DI-Bündel von vor dem Umstieg oder ein abgelaufener Key: Kein Aufruf ging
    // raus, „fehlt"/„abgelaufen" leitet die Oberfläche selbst ab (ADR-0004).
    const kv = fakeKv(["user:paul:garmin"]);
    const { archiv, geschrieben } = fakeArchiv();

    const bilanzen = await laufeKoerperdatenCron({
      kv,
      archiv,
      heute: "2026-03-15",
      buildClient: async () => {
        throw new GarminKeyFehlt("paul");
      },
      fetchLive: zeitraum,
      ...stilleLogs,
    });

    expect(kv.geschrieben.has(MARKER)).toBe(false);
    expect(geschrieben).toEqual([]);
    expect(bilanzen[0]).toMatchObject({ userId: "paul", offen: 0 });
  });

  it("setzt ihn, wenn kein einziger offener Tag durchkam", async () => {
    const kv = fakeKv(["user:paul:garmin"]);
    const { archiv } = fakeArchiv();

    await laufeKoerperdatenCron({
      kv,
      archiv,
      heute: "2026-03-15",
      buildClient: async () => client,
      fetchLive: async () => {
        throw new Error("Garmin 500");
      },
      ...stilleLogs,
    });

    expect(kv.geschrieben.has(MARKER)).toBe(true);
  });

  it("schickt bei einem abgelehnten Key zum neuen Key", async () => {
    const kv = fakeKv(["user:paul:garmin"]);
    const { archiv } = fakeArchiv();

    await laufeKoerperdatenCron({
      kv,
      archiv,
      heute: "2026-03-15",
      buildClient: async () => client,
      fetchLive: async () => {
        throw new GarminKeyUngueltig(401);
      },
      ...stilleLogs,
    });

    expect(JSON.parse(kv.geschrieben.get(MARKER)!).meldung).toBe(GARMIN_KEY_ABGELEHNT);
  });

  it("löscht ihn, sobald wieder ein Tag durchkommt", async () => {
    const kv = fakeKv(["user:paul:garmin"]);
    await kv.put(MARKER, JSON.stringify({ meldung: "von gestern", seit: "2026-03-14" }));
    const { archiv } = fakeArchiv();

    await laufeKoerperdatenCron({
      kv,
      archiv,
      heute: "2026-03-15",
      buildClient: async () => client,
      fetchLive: zeitraum,
      ...stilleLogs,
    });

    expect(kv.geschrieben.has(MARKER)).toBe(false);
  });
});

describe("laufeKoerperdatenCron: Aktivitäten im selben Lauf", () => {
  const HEUTE_A = "2026-03-02";
  const LAUF_GESTERN = { ...AKTIVITAET_LAUF, activityId: 3001, startTimeLocal: "2026-03-01 08:00:00" };
  const LAUF_ALT = { ...AKTIVITAET_LAUF, activityId: 3002, startTimeLocal: "2026-02-10 08:00:00" };

  it("sucht das ganze Nachlauffenster ab und importiert, was fehlt", async () => {
    const quelle = garminAttrappe([LAUF_GESTERN, LAUF_ALT]);
    const aktivitaeten = speicherArchiv();

    const [bilanz] = await laufeKoerperdatenCron({
      kv: fakeKv(["user:paul:garmin"]),
      archiv: fakeArchiv().archiv,
      aktivitaeten,
      heute: HEUTE_A,
      buildClient: async () => quelle as unknown as GarminClient,
      fetchLive: zeitraum,
      ...stilleLogs,
    });

    // Das Fenster reicht 14 Tage zurück bis gestern — der Lauf vom 10.02. liegt davor.
    expect(quelle.sucheAktivitaeten).toHaveBeenCalledWith("2026-02-16", "2026-03-01");
    expect([...aktivitaeten.zeilen.keys()]).toEqual([3001]);
    expect(bilanz!.aktivitaeten).toEqual({ gefunden: 1, importiert: 1, gescheitert: [] });
  });

  it("lässt die Körperdaten stehen, wenn die Aktivitätssuche scheitert", async () => {
    const quelle = garminAttrappe([]);
    quelle.sucheAktivitaeten.mockRejectedValue(new Error("HTTP 503"));
    const { archiv, geschrieben } = fakeArchiv();

    const [bilanz] = await laufeKoerperdatenCron({
      kv: fakeKv(["user:paul:garmin"]),
      archiv,
      aktivitaeten: speicherArchiv(),
      heute: HEUTE_A,
      buildClient: async () => quelle as unknown as GarminClient,
      fetchLive: zeitraum,
      ...stilleLogs,
    });

    expect(geschrieben.length).toBeGreaterThan(0);
    expect(bilanz!.aktivitaeten).toEqual({ fehler: "HTTP 503" });
  });
});
