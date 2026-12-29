import { describe, expect, it } from "vitest";

import {
  markiereUnvollstaendige,
  unvollstaendigHinweis,
  unvollstaendigMarke,
  unvollstaendigeWochen,
} from "~~/shared/garmin/unvollstaendigeWochen";

describe("unvollstaendigeWochen", () => {
  it("zählt die offenen Tage je ISO-Woche, aufsteigend", () => {
    expect(unvollstaendigeWochen(["2026-06-23", "2026-06-15", "2026-06-16", "2026-06-17", "2026-06-22"])).toEqual([
      { woche: "2026-W25", tage: 3 },
      { woche: "2026-W26", tage: 2 },
    ]);
  });

  it("liefert nichts ohne offene Tage", () => {
    expect(unvollstaendigeWochen([])).toEqual([]);
  });
});

describe("unvollstaendigMarke", () => {
  it("nennt die Zahl der Tage im richtigen Numerus", () => {
    expect(unvollstaendigMarke(3)).toBe("unvollständig (3 Tage noch nicht geholt)");
    expect(unvollstaendigMarke(1)).toBe("unvollständig (1 Tag noch nicht geholt)");
  });
});

describe("unvollstaendigHinweis", () => {
  const wochen = [{ woche: "2026-W25", tage: 3 }, { woche: "2026-W26", tage: 1 }];

  it("sagt bei einem Anstoß: Hintergrund, ein Satz an den Athleten, später noch einmal fragen", () => {
    const text = unvollstaendigHinweis(wochen, "angestossen", { aelterAlsJahr: false });
    expect(text).toContain("2026-W25 (3 Tage), 2026-W26 (1 Tag)");
    expect(text).toContain("jetzt im Hintergrund");
    expect(text).toContain("eine Stunde");
    expect(text).toContain("in einem Satz");
    expect(text).toContain("in etwa einer Stunde noch einmal fragen");
    expect(text).toContain("ein erneuter Abruf jetzt bringt nichts");
    expect(text).not.toContain("älter als ein Jahr");
  });

  it("sagt bei einem laufenden Lauf, dass es schon geholt wird", () => {
    expect(unvollstaendigHinweis(wochen, "laeuft", { aelterAlsJahr: false })).toContain("bereits im Hintergrund");
  });

  it("behält für Tage jenseits des Jahres das erneute Abrufen", () => {
    expect(unvollstaendigHinweis(wochen, "angestossen", { aelterAlsJahr: true })).toContain("älter als ein Jahr");
  });

  it("verspricht ohne Anstoß nichts im Hintergrund", () => {
    const text = unvollstaendigHinweis(wochen, "nichts", { aelterAlsJahr: false });
    expect(text).not.toContain("Hintergrund");
    expect(text).toContain("noch einmal abrufen");
  });
});

describe("markiereUnvollstaendige", () => {
  const zeilen = [
    { week: "2026-W24", sport: "running" },
    { week: "2026-W25", sport: "running" },
    { week: "2026-W25", sport: "cycling" },
  ];

  it("markiert jede Zeile einer unvollständigen Woche, vollständige Wochen nicht", () => {
    expect(markiereUnvollstaendige(zeilen, [{ woche: "2026-W25", tage: 3 }])).toEqual([
      { week: "2026-W24", sport: "running" },
      { week: "2026-W25", sport: "running", unvollstaendig: "unvollständig (3 Tage noch nicht geholt)" },
      { week: "2026-W25", sport: "cycling", unvollstaendig: "unvollständig (3 Tage noch nicht geholt)" },
    ]);
  });

  it("gibt einer unvollständigen Woche ganz ohne Zeile eine Nullzeile, einsortiert nach Woche", () => {
    const ergebnis = markiereUnvollstaendige(zeilen, [{ woche: "2026-W23", tage: 7 }]);

    expect(ergebnis.map((z) => z.week)).toEqual(["2026-W23", "2026-W24", "2026-W25", "2026-W25"]);
    expect(ergebnis[0]).toMatchObject({ sport: null, count: 0, unvollstaendig: "unvollständig (7 Tage noch nicht geholt)" });
  });

  it("lässt die Zeilen ohne unvollständige Woche unberührt", () => {
    expect(markiereUnvollstaendige(zeilen, [])).toEqual(zeilen);
  });
});
