import { describe, expect, it } from "vitest";

import { begrenzeZeitraum, istKalenderdatum } from "./zeitraumGrenze.js";

describe("istKalenderdatum", () => {
  it("nimmt ein gültiges Datum YYYY-MM-DD, auch den Schalttag", () => {
    expect(istKalenderdatum("2026-11-30")).toBe(true);
    expect(istKalenderdatum("2028-02-29")).toBe(true);
  });

  it("lehnt ab, was nicht zweistellig geschrieben ist — sonst wirft addDays einen RangeError", () => {
    expect(istKalenderdatum("2026-1-5")).toBe(false);
    expect(istKalenderdatum("2026-01-05T00:00")).toBe(false);
    expect(istKalenderdatum("")).toBe(false);
  });

  it("lehnt Tage ab, die es nicht gibt — statt still auf den Folgemonat zu rollen", () => {
    expect(istKalenderdatum("2026-11-31")).toBe(false);
    expect(istKalenderdatum("2026-02-29")).toBe(false);
    expect(istKalenderdatum("2026-13-01")).toBe(false);
    expect(istKalenderdatum("2026-00-10")).toBe(false);
  });
});

describe("begrenzeZeitraum", () => {
  it("lässt einen Zeitraum innerhalb der Höchstspanne unverändert", () => {
    expect(begrenzeZeitraum("2026-01-01", "2026-12-31", 366)).toEqual({
      start: "2026-01-01",
      end: "2026-12-31",
      hinweis: null,
    });
  });

  it("nimmt auch einen einzelnen Tag", () => {
    expect(begrenzeZeitraum("2026-03-02", "2026-03-02", 366)).toMatchObject({ hinweis: null });
  });

  it("kappt einen zu langen Zeitraum vorn und behält das Ende — die jüngsten Tage zählen", () => {
    const ergebnis = begrenzeZeitraum("2018-01-01", "2026-11-30", 366);

    expect(ergebnis).toMatchObject({ start: "2025-11-30", end: "2026-11-30" });
    if (!("hinweis" in ergebnis)) throw new Error("erwartet einen gekappten Zeitraum");
    expect(ergebnis.hinweis).toContain("2025-11-30");
    expect(ergebnis.hinweis).toContain("2018-01-01");
  });

  it("lehnt einen Zeitraum ab, dessen Start nach dem Ende liegt", () => {
    const ergebnis = begrenzeZeitraum("2026-03-05", "2026-03-01", 366);

    expect(ergebnis).toHaveProperty("fehler");
    if (!("fehler" in ergebnis)) throw new Error("erwartet einen Fehler");
    expect(ergebnis.fehler).toContain("2026-03-05");
  });
});
