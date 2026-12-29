import { describe, it, expect, vi } from "vitest";
import { getKoerperdatenRange } from "~~/shared/garmin/koerperdatenReadThrough";
import type { KoerperdatenStore } from "~~/shared/garmin/koerperdatenReadThrough";
import type { Koerperdaten } from "~~/shared/garmin/formatKoerperdaten";
import { addDays } from "~~/shared/garmin/koerperdatenNachlauf";

/**
 * Minimaler Koerperdaten-Datensatz für ein Datum. Über stressAvg lassen sich
 * zwei Stände desselben Tages (archiviert vs. live) unterscheiden.
 */
function daten(date: string, stressAvg: number | null = null): Koerperdaten {
  return {
    date,
    hrv: null,
    sleep: null,
    stress: stressAvg === null ? null : { avg: stressAvg, max: null },
    body_battery: null,
    vo2max: null,
  };
}

/**
 * Ein Live-Pfad, der jeden Tag des angefragten Zeitraums mit `stressAvg` liefert —
 * und für Zeiträume, die einen Tag aus `kaputt` enthalten, scheitert.
 */
function live(stressAvg: number | null = null, kaputt: string[] = []) {
  return vi.fn(async (start: string, end: string) => {
    if (kaputt.some((d) => start <= d && d <= end)) throw new Error("Garmin 502");
    const tage: Koerperdaten[] = [];
    for (let d = start; d <= end; d = addDays(d, 1)) tage.push(daten(d, stressAvg));
    return tage;
  });
}

/** In-Memory-Archiv: readRange liefert die sortierten vorhandenen Tage im Bereich. */
function makeStore(initial: Koerperdaten[] = []) {
  const store = new Map(initial.map((d) => [d.date, d]));
  return {
    archive: {
      readRange: vi.fn(async (_userId: string, start: string, end: string) =>
        [...store.values()]
          .filter((d) => d.date >= start && d.date <= end)
          .sort((a, b) => a.date.localeCompare(b.date)),
      ),
      upsert: vi.fn(async (_userId: string, date: string, d: Koerperdaten) => {
        store.set(date, d);
      }),
    } satisfies KoerperdatenStore,
    store,
  };
}

const BASIS = { userId: "paul", heute: "2026-06-20" };

describe("getKoerperdatenRange", () => {
  it("gibt vorhandene Tage zurück, ohne live nachzuladen", async () => {
    const { archive } = makeStore([daten("2026-06-13"), daten("2026-06-14")]);
    const fetchLive = live();

    const { koerperdaten } = await getKoerperdatenRange({
      ...BASIS,
      store: archive,
      fetchLive,
      start: "2026-06-13",
      end: "2026-06-14",
    });

    expect(koerperdaten).toEqual([daten("2026-06-13"), daten("2026-06-14")]);
    expect(fetchLive).not.toHaveBeenCalled();
  });

  it("lädt einen fehlenden Tag live nach, upsertet ihn und liefert ihn mit", async () => {
    const { archive, store } = makeStore();
    const fetchLive = live();

    const { koerperdaten } = await getKoerperdatenRange({
      ...BASIS,
      store: archive,
      fetchLive,
      start: "2026-06-13",
      end: "2026-06-13",
    });

    expect(fetchLive).toHaveBeenCalledWith("2026-06-13", "2026-06-13");
    expect(archive.upsert).toHaveBeenCalledWith("paul", "2026-06-13", daten("2026-06-13"));
    expect(store.get("2026-06-13")).toEqual(daten("2026-06-13"));
    expect(koerperdaten).toEqual([daten("2026-06-13")]);
  });

  it("holt Lücken als einen Zeitraum, schreibt aber nur die Lücken", async () => {
    const { archive } = makeStore([daten("2026-06-12", 20), daten("2026-06-14", 20)]);
    const fetchLive = live(44);

    const { koerperdaten } = await getKoerperdatenRange({
      ...BASIS,
      store: archive,
      fetchLive,
      start: "2026-06-11",
      end: "2026-06-15",
    });

    expect(fetchLive.mock.calls).toEqual([["2026-06-11", "2026-06-15"]]);
    expect(archive.upsert.mock.calls.map(([, d]) => d)).toEqual([
      "2026-06-11",
      "2026-06-13",
      "2026-06-15",
    ]);
    // Der mitgeholte, archivierte 12. und 14. bleiben, wie sie waren.
    expect(koerperdaten.map((d) => d.stress?.avg)).toEqual([44, 20, 44, 20, 44]);
  });

  it("teilt einen langen Zeitraum in Abrufe von höchstens 31 Tagen", async () => {
    const { archive } = makeStore();
    const fetchLive = live();

    const { koerperdaten } = await getKoerperdatenRange({
      ...BASIS,
      store: archive,
      fetchLive,
      start: "2026-04-01",
      end: "2026-05-10",
    });

    expect(fetchLive.mock.calls).toEqual([
      ["2026-04-01", "2026-05-01"],
      ["2026-05-02", "2026-05-10"],
    ]);
    expect(koerperdaten).toHaveLength(40);
  });

  it("holt heute live nach, obwohl der Tag schon im Archiv liegt", async () => {
    const { archive, store } = makeStore([daten("2026-06-20", 20)]);

    const { koerperdaten, hinweise } = await getKoerperdatenRange({
      ...BASIS,
      store: archive,
      fetchLive: live(44),
      start: "2026-06-20",
      end: "2026-06-20",
    });

    expect(koerperdaten).toEqual([daten("2026-06-20", 44)]);
    expect(store.get("2026-06-20")).toEqual(daten("2026-06-20", 44));
    expect(hinweise).toEqual([]);
  });

  it("lässt vorgestern und älter im Archiv, holt nur heute und gestern live", async () => {
    const { archive } = makeStore([
      daten("2026-06-17", 20),
      daten("2026-06-18", 20),
      daten("2026-06-19", 20),
      daten("2026-06-20", 20),
    ]);
    const fetchLive = live(44);

    const { koerperdaten } = await getKoerperdatenRange({
      ...BASIS,
      store: archive,
      fetchLive,
      start: "2026-06-17",
      end: "2026-06-20",
    });

    expect(fetchLive.mock.calls).toEqual([["2026-06-19", "2026-06-20"]]);
    expect(koerperdaten).toEqual([
      daten("2026-06-17", 20),
      daten("2026-06-18", 20),
      daten("2026-06-19", 44),
      daten("2026-06-20", 44),
    ]);
  });

  it("liefert bei fehlgeschlagenem Live-Abruf den archivierten Stand plus Hinweis", async () => {
    const { archive } = makeStore([daten("2026-06-18", 20), daten("2026-06-20", 20)]);

    const { koerperdaten, hinweise } = await getKoerperdatenRange({
      ...BASIS,
      store: archive,
      fetchLive: live(44, ["2026-06-20"]),
      start: "2026-06-18",
      end: "2026-06-20",
    });

    // 19. und 20. liegen im selben Abruf und scheitern gemeinsam.
    expect(koerperdaten).toEqual([daten("2026-06-18", 20), daten("2026-06-20", 20)]);
    expect(hinweise).toHaveLength(2);
    expect(hinweise[0]).toContain("für 2026-06-20");
    expect(hinweise[0]).toMatch(/archivierte Stand/i);
    expect(hinweise[1]).toContain("für 2026-06-19");
    expect(hinweise[1]).toMatch(/kein archivierter Stand/i);
  });

  it("nennt die Tage eines gescheiterten Zeitraums in einem Satz statt einzeln", async () => {
    const { archive } = makeStore();

    const { koerperdaten, hinweise } = await getKoerperdatenRange({
      ...BASIS,
      store: archive,
      fetchLive: live(44, ["2026-06-10"]),
      start: "2026-06-10",
      end: "2026-06-12",
    });

    expect(koerperdaten).toEqual([]);
    expect(hinweise).toEqual([
      expect.stringContaining("für die Tage 2026-06-10, 2026-06-11 und 2026-06-12"),
    ]);
    expect(hinweise[0]).toContain("Diese Tage fehlen");
  });
});
