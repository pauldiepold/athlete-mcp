import { describe, expect, it } from "vitest";

import { dauer, kmText, zahl } from "~~/shared/zahl";

describe("zahl", () => {
  it("schreibt Dezimalzahlen mit Komma, ohne feste Stellen so genau wie der Wert", () => {
    expect(zahl(3.1)).toBe("3,1");
    expect(zahl(21.1)).toBe("21,1");
    expect(zahl(54)).toBe("54");
  });

  it("rundet auf feste Nachkommastellen", () => {
    expect(zahl(34.34, 1)).toBe("34,3");
    expect(zahl(8, 1)).toBe("8,0");
    expect(zahl(0.4, 2)).toBe("0,40");
  });

  it("trennt Tausender mit Punkt", () => {
    expect(zahl(20000)).toBe("20.000");
    expect(zahl(1234567.5, 1)).toBe("1.234.567,5");
    expect(zahl(999)).toBe("999");
  });

  it("behält das Vorzeichen", () => {
    expect(zahl(-1234.5)).toBe("-1.234,5");
  });
});

describe("kmText", () => {
  it("schreibt Kilometer mit einer Nachkommastelle und Komma", () => {
    expect(kmText(34.34)).toBe("34,3 km");
    expect(kmText(10)).toBe("10,0 km");
  });
});

describe("dauer", () => {
  it("schreibt H:MM:SS ab einer Stunde und M:SS darunter", () => {
    expect(dauer(11081)).toBe("3:04:41");
    expect(dauer(3600)).toBe("1:00:00");
    expect(dauer(2700)).toBe("45:00");
    expect(dauer(5)).toBe("0:05");
  });

  it("schreibt auf Wunsch auch unter einer Stunde die Stunden", () => {
    expect(dauer(1800, { stundenImmer: true })).toBe("0:30:00");
    expect(dauer(4500, { stundenImmer: true })).toBe("1:15:00");
  });

  it("rundet auf ganze Sekunden, ohne 60 Sekunden zu schreiben", () => {
    expect(dauer(59.6)).toBe("1:00");
    expect(dauer(3599.6, { stundenImmer: true })).toBe("1:00:00");
  });

  it("lässt null null sein", () => {
    expect(dauer(null)).toBeNull();
  });
});
