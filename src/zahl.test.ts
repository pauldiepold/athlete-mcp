import { describe, expect, it } from "vitest";

import { kmText, zahl } from "./zahl.js";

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
