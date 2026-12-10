import { describe, expect, it } from "vitest";

import type { Eintrag } from "../src/steuerung/arten.js";
import { alsText, vollsteWoche, zaehle } from "../scripts/zaehlung.js";

/**
 * Die reine Logik des Zählskripts (Issue #95). Gezählt wird über Einträge, ausgegeben
 * werden nur Zahlen.
 */

function eintrag(art: string, titel: string, felder: Partial<Eintrag["stand"]> = {}): Eintrag {
  return {
    id: `e${Math.random()}`,
    art,
    stand: { titel, status: "aktiv", woche: null, sperre: false, ...felder },
  } as unknown as Eintrag;
}

describe("zaehle", () => {
  it("zählt je Art und Status, Sperren und Einträge mit und ohne Woche", () => {
    const z = zaehle([
      eintrag("regel", "A"),
      eintrag("regel", "B", { status: "verworfen", sperre: true }),
      eintrag("tag", "C", { woche: "2026-W50" }),
    ]);

    expect(z.jeArt).toEqual({ regel: { aktiv: 1, verworfen: 1 }, tag: { aktiv: 1 } });
    expect(z.sperren).toBe(1);
    expect(z.ohneWoche).toBe(2);
    expect(z.mitWoche).toBe(1);
  });

  it("zählt gleiche Art und Titel als mögliches Duplikat, Verworfenes nicht", () => {
    const z = zaehle([
      eintrag("regel", "Ampel"),
      eintrag("regel", " ampel "),
      eintrag("regel", "Ampel", { status: "verworfen" }),
      eintrag("beobachtung", "Ampel"),
    ]);

    expect(z.moeglicheDuplikate).toBe(1);
  });
});

describe("vollsteWoche", () => {
  it("nimmt die Woche mit den meisten Einträgen, bei Gleichstand die neueste", () => {
    expect(vollsteWoche([
      eintrag("tag", "a", { woche: "2026-W48" }),
      eintrag("tag", "b", { woche: "2026-W49" }),
      eintrag("tag", "c", { woche: "2026-W49" }),
    ])).toBe("2026-W49");
    expect(vollsteWoche([eintrag("tag", "a", { woche: "2026-W48" }), eintrag("tag", "b", { woche: "2026-W49" })])).toBe("2026-W49");
    expect(vollsteWoche([eintrag("regel", "a")])).toBeNull();
  });
});

describe("alsText", () => {
  it("gibt keinen Titel aus", () => {
    const text = alsText("u1", zaehle([eintrag("regel", "Geheimer Titel")]), [{ was: "Woche", zeichen: 12 }], "läuft");

    expect(text).not.toContain("Geheimer Titel");
    expect(text).toContain("regel: aktiv 1");
    expect(text).toContain("Woche: 12");
  });
});
