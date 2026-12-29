import { describe, expect, it } from "vitest";

import { garminAttrappe, speicherArchiv } from "../../../helpers/garmin/aktivitaetAttrappen";
import { AKTIVITAET_KRAFT, AKTIVITAET_LAUF } from "../../../helpers/garmin/personalApiAntworten";
import { GarminAbrufFehler } from "~~/shared/garmin/garminClient";
import { GarminKeyUngueltig } from "~~/shared/garmin/garminZugang";
import { importiereAktivitaeten } from "~~/shared/garmin/aktivitaetImport";

const LAUF_TAG2 = {
  ...AKTIVITAET_LAUF,
  activityId: 1003,
  startTimeLocal: "2026-03-03 07:00:00",
};

describe("importiereAktivitaeten", () => {
  it("archiviert jede neue Aktivität mit Runden in D1 und Original, Detail und Verläufen in R2", async () => {
    const archiv = speicherArchiv();
    const quelle = garminAttrappe([AKTIVITAET_LAUF]);

    const bilanz = await importiereAktivitaeten({
      quelle,
      store: archiv,
      userId: "paul",
      start: "2026-03-02",
      end: "2026-03-02",
    });

    expect(bilanz).toEqual({ gefunden: 1, importiert: 1, gescheitert: [] });
    expect(archiv.zeilen.get(1001)!.laps).toHaveLength(5);
    const blobs = archiv.blobs.get(1001)!;
    // Das Original, wie Garmin es lieferte — nicht neu verpackt.
    expect(blobs.original).toBe(await quelle.getAktivitaetFit.mock.results[0]!.value);
    expect(blobs.detail).toBe('{"activityId":1001}');
    expect(blobs.verlaeufe?.time_s).toHaveLength(120);
  });

  it("lädt Vorhandenes nicht noch einmal herunter", async () => {
    const archiv = speicherArchiv();
    const quelle = garminAttrappe([AKTIVITAET_LAUF, AKTIVITAET_KRAFT]);
    await importiereAktivitaeten({ quelle, store: archiv, userId: "paul", start: "2026-03-02", end: "2026-03-02" });
    quelle.getAktivitaetFit.mockClear();

    const bilanz = await importiereAktivitaeten({ quelle, store: archiv, userId: "paul", start: "2026-03-02", end: "2026-03-02" });

    expect(bilanz).toEqual({ gefunden: 2, importiert: 0, gescheitert: [] });
    expect(quelle.getAktivitaetFit).not.toHaveBeenCalled();
  });

  it("merkt sich abgefragte Tage — auch die ohne Aktivität", async () => {
    const archiv = speicherArchiv();

    await importiereAktivitaeten({
      quelle: garminAttrappe([AKTIVITAET_LAUF]),
      store: archiv,
      userId: "paul",
      start: "2026-03-01",
      end: "2026-03-03",
    });

    expect([...archiv.tage].sort()).toEqual(["2026-03-01", "2026-03-02", "2026-03-03"]);
  });

  it("markiert auf Wunsch nur die gebrauchten Tage", async () => {
    const archiv = speicherArchiv();

    await importiereAktivitaeten({
      quelle: garminAttrappe([]),
      store: archiv,
      userId: "paul",
      start: "2026-03-01",
      end: "2026-03-05",
      tage: ["2026-03-01", "2026-03-05"],
    });

    expect([...archiv.tage].sort()).toEqual(["2026-03-01", "2026-03-05"]);
  });

  it("lässt einen gescheiterten Import offen: weder Zeile noch markierter Tag", async () => {
    const archiv = speicherArchiv();

    const bilanz = await importiereAktivitaeten({
      quelle: garminAttrappe([AKTIVITAET_LAUF, LAUF_TAG2], [1001]),
      store: archiv,
      userId: "paul",
      start: "2026-03-02",
      end: "2026-03-03",
      logFehler: () => {},
    });

    expect(bilanz.importiert).toBe(1);
    expect(bilanz.gescheitert).toEqual([
      { id: 1001, date: "2026-03-02", fehler: "Garmin Personal API HTTP 500" },
    ]);
    expect(archiv.zeilen.has(1001)).toBe(false);
    expect([...archiv.tage]).toEqual(["2026-03-03"]);
  });

  it("holt für eine von Hand angelegte Aktivität kein FIT — es gibt keins", async () => {
    const archiv = speicherArchiv();
    const quelle = garminAttrappe([{ ...AKTIVITAET_LAUF, manualActivity: true }]);

    await importiereAktivitaeten({ quelle, store: archiv, userId: "paul", start: "2026-03-02", end: "2026-03-02" });

    expect(quelle.getAktivitaetFit).not.toHaveBeenCalled();
    expect(archiv.zeilen.get(1001)).toMatchObject({ laps: [], has_streams: false });
    expect(archiv.blobs.get(1001)).toMatchObject({ original: null, verlaeufe: null });
  });

  it.each([404, 410])("behandelt ein FIT mit HTTP %i wie „kein FIT“ — Eckdaten ohne Runden, Tag abgefragt", async (status) => {
    const archiv = speicherArchiv();
    const quelle = garminAttrappe([AKTIVITAET_LAUF]);
    quelle.getAktivitaetFit.mockRejectedValue(new GarminAbrufFehler(status, "/download-service/files/activity/1001"));

    const bilanz = await importiereAktivitaeten({
      quelle,
      store: archiv,
      userId: "paul",
      start: "2026-03-02",
      end: "2026-03-02",
    });

    expect(bilanz).toEqual({ gefunden: 1, importiert: 1, gescheitert: [] });
    expect(archiv.zeilen.get(1001)).toMatchObject({ laps: [], has_streams: false });
    expect(archiv.blobs.get(1001)).toMatchObject({ original: null, verlaeufe: null });
    expect([...archiv.tage]).toEqual(["2026-03-02"]);
  });

  it("wiederholt dagegen ein FIT, das mit HTTP 500 scheitert", async () => {
    const archiv = speicherArchiv();

    const bilanz = await importiereAktivitaeten({
      quelle: garminAttrappe([AKTIVITAET_LAUF], [1001]),
      store: archiv,
      userId: "paul",
      start: "2026-03-02",
      end: "2026-03-02",
      logFehler: () => {},
    });

    expect(bilanz.gescheitert).toHaveLength(1);
    expect(archiv.zeilen.has(1001)).toBe(false);
  });

  it("bricht ab, wenn Garmin den Key ablehnt — jede weitere Aktivität liefe in dasselbe", async () => {
    const quelle = garminAttrappe([AKTIVITAET_LAUF, AKTIVITAET_KRAFT]);
    quelle.getAktivitaetDetail.mockRejectedValue(new GarminKeyUngueltig(401));

    await expect(
      importiereAktivitaeten({ quelle, store: speicherArchiv(), userId: "paul", start: "2026-03-02", end: "2026-03-02" }),
    ).rejects.toBeInstanceOf(GarminKeyUngueltig);
    expect(quelle.getAktivitaetDetail).toHaveBeenCalledTimes(1);
  });

  it("hört nach der erlaubten Zahl an Downloads auf und lässt den Rest für später offen", async () => {
    const archiv = speicherArchiv();
    const quelle = garminAttrappe([LAUF_TAG2, AKTIVITAET_LAUF]);

    const bilanz = await importiereAktivitaeten({
      quelle,
      store: archiv,
      userId: "paul",
      start: "2026-03-02",
      end: "2026-03-03",
      hoechstens: 1,
    });

    // Neueste zuerst, wie Garmin sortiert — die jüngere Einheit kommt durch.
    expect(bilanz).toEqual({ gefunden: 2, importiert: 1, gescheitert: [], aufgeschoben: 1 });
    expect([...archiv.zeilen.keys()]).toEqual([1003]);
    expect([...archiv.tage]).toEqual(["2026-03-03"]);
  });

  it("archiviert ein FIT, das sich nicht lesen lässt, als Original — mit Eckdaten, ohne Runden", async () => {
    // Ein unlesbares FIT bleibt unlesbar; ein Fehlschlag hielte seinen Tag für immer
    // offen, und jeder Abruf lüde es aufs Neue herunter.
    const archiv = speicherArchiv();
    const quelle = garminAttrappe([AKTIVITAET_LAUF]);
    const kaputt = new Uint8Array([1, 2, 3]);
    quelle.getAktivitaetFit.mockResolvedValue(kaputt);

    const bilanz = await importiereAktivitaeten({
      quelle, store: archiv, userId: "paul", start: "2026-03-02", end: "2026-03-02", logFehler: () => {},
    });

    expect(bilanz).toEqual({ gefunden: 1, importiert: 1, gescheitert: [] });
    expect(archiv.zeilen.get(1001)).toMatchObject({ laps: [], has_streams: false, distance_km: 6.1 });
    expect(archiv.blobs.get(1001)!.original).toBe(kaputt);
    expect(archiv.tage.has("2026-03-02")).toBe(true);
  });

  it("markiert jeden Tag, sobald seine Aktivitäten geschrieben sind — ein abgebrochener Lauf hinterlässt Fortschritt", async () => {
    // Issue #81: Ein Hintergrundlauf kann mitten im Import enden. Was bis dahin
    // vollständig im Archiv ist, soll nicht noch einmal gefragt werden.
    const archiv = speicherArchiv();
    // Neueste zuerst: 03.03. kommt durch, am 02.03. bricht der Lauf ab.
    const quelle = garminAttrappe([LAUF_TAG2, AKTIVITAET_KRAFT, AKTIVITAET_LAUF]);
    quelle.getAktivitaetDetail.mockImplementation(async (id: number) => {
      if (id === 1001) throw new GarminKeyUngueltig(401);
      return `{"activityId":${id}}`;
    });

    await expect(
      importiereAktivitaeten({ quelle, store: archiv, userId: "paul", start: "2026-03-01", end: "2026-03-03" }),
    ).rejects.toBeInstanceOf(GarminKeyUngueltig);

    // Der 01.03. hat keine Aktivität, der 03.03. ist vollständig; der 02.03. nur halb.
    expect([...archiv.tage].sort()).toEqual(["2026-03-01", "2026-03-03"]);
    expect(archiv.zeilen.has(1002)).toBe(true);
  });

  it("bricht auf Wunsch bei einem 429 ab, statt die übrigen Aktivitäten in dasselbe Rate-Limit zu schicken", async () => {
    const archiv = speicherArchiv();
    const quelle = garminAttrappe([LAUF_TAG2, AKTIVITAET_LAUF]);
    quelle.getAktivitaetDetail.mockRejectedValueOnce(new GarminAbrufFehler(429, "/activity-service/activity/1003"));

    await expect(
      importiereAktivitaeten({
        quelle,
        store: archiv,
        userId: "paul",
        start: "2026-03-02",
        end: "2026-03-03",
        abbruchBeiRateLimit: true,
      }),
    ).rejects.toThrow("HTTP 429");
    expect(quelle.getAktivitaetDetail).toHaveBeenCalledTimes(1);
  });

  it("sammelt ein 429 ohne diesen Wunsch wie jeden anderen gescheiterten Import", async () => {
    const archiv = speicherArchiv();
    const quelle = garminAttrappe([LAUF_TAG2, AKTIVITAET_LAUF]);
    quelle.getAktivitaetDetail.mockRejectedValueOnce(new GarminAbrufFehler(429, "/activity-service/activity/1003"));

    const bilanz = await importiereAktivitaeten({
      quelle,
      store: archiv,
      userId: "paul",
      start: "2026-03-02",
      end: "2026-03-03",
      logFehler: () => {},
    });

    expect(bilanz.gescheitert.map((g) => g.id)).toEqual([1003]);
    expect(archiv.zeilen.has(1001)).toBe(true);
  });
});
