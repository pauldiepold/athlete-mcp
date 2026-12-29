import { describe, expect, it } from "vitest";

import { begrenzeZeitraum } from "~~/shared/garmin/zeitraumGrenze";

describe("begrenzeZeitraum", () => {
  it("lässt einen Zeitraum innerhalb der Höchstspanne unverändert", () => {
    expect(begrenzeZeitraum("2026-01-01", "2026-12-31", 366)).toEqual({
      vertauscht: false,
      start: "2026-01-01",
      end: "2026-12-31",
      gekappt: false,
    });
  });

  it("nimmt auch einen einzelnen Tag", () => {
    expect(begrenzeZeitraum("2026-03-02", "2026-03-02", 366)).toMatchObject({ gekappt: false });
  });

  it("kappt einen zu langen Zeitraum vorn und behält das Ende — die jüngsten Tage zählen", () => {
    expect(begrenzeZeitraum("2018-01-01", "2026-11-30", 366)).toEqual({
      vertauscht: false,
      start: "2025-11-30",
      end: "2026-11-30",
      gekappt: true,
    });
  });

  it("erkennt einen Zeitraum, dessen Start nach dem Ende liegt", () => {
    expect(begrenzeZeitraum("2026-03-05", "2026-03-01", 366)).toEqual({ vertauscht: true });
  });
});
