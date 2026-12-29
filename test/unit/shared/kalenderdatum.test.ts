import { describe, expect, it } from "vitest";

import { istKalenderdatum } from "~~/shared/kalenderdatum";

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
