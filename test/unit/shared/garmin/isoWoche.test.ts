import { describe, it, expect } from "vitest";
import { isValidKw } from "~~/shared/steuerung/steuerungStore";
import { isoWoche, istKalenderwoche, tageVor, wochenAbstand, wochenTage, wochenZeitraum } from "~~/shared/garmin/isoWoche";

/** Jeder Kalendertag von `von` bis `bis` (inklusive). */
function tageVon(von: string, bis: string): string[] {
  const tage: string[] = [];
  for (const d = new Date(`${von}T00:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
    const tag = d.toISOString().slice(0, 10);
    if (tag > bis) return tage;
    tage.push(tag);
  }
}

describe("isoWoche", () => {
  it("bildet einen Tag mitten im Jahr auf seine Kalenderwoche ab", () => {
    expect(isoWoche("2026-06-13")).toBe("2026-W24");
  });

  // Die Woche läuft von Montag bis Sonntag: alle sieben Tage tragen denselben
  // Schlüssel, der Montag danach einen neuen. Sonst landete ein Sonntagslauf im
  // Wocheneintrag der Folgewoche.
  it("gibt allen Tagen von Montag bis Sonntag denselben Schlüssel", () => {
    const woche = [
      "2026-06-08",
      "2026-06-09",
      "2026-06-10",
      "2026-06-11",
      "2026-06-12",
      "2026-06-13",
      "2026-06-14",
    ];

    expect(woche.map(isoWoche)).toEqual(woche.map(() => "2026-W24"));
    expect(isoWoche("2026-06-15")).toBe("2026-W25");
  });

  // Der klassische Fehlerfall: ein Januartag trägt nicht zwingend das Jahr seines
  // Kalenders. Wer hier das Kalenderjahr nimmt, schreibt einen Tag in eine Woche
  // „2021-W53", die es im Store nie geben wird.
  it("ordnet einen 1. Januar der letzten Woche des Vorjahres zu, wenn er dort liegt", () => {
    expect(isoWoche("2021-01-01")).toBe("2020-W53");
    expect(isoWoche("2005-01-01")).toBe("2004-W53");
    expect(isoWoche("2016-01-03")).toBe("2015-W53");
  });

  // Und dieselbe Grenze von der anderen Seite: die letzten Dezembertage gehören
  // schon zur ersten Woche des Folgejahres.
  it("ordnet Dezembertage der ersten Woche des Folgejahres zu, wenn sie dort liegen", () => {
    expect(isoWoche("2019-12-30")).toBe("2020-W01");
    expect(isoWoche("2024-12-30")).toBe("2025-W01");
  });

  // Die Wochen um den 1. Januar herum, Tag für Tag: der Sprung ins neue
  // Wochen-Jahr passiert am Montag, nicht am Neujahrstag.
  it("führt die Wochen um den 1. Januar herum lückenlos über den Jahreswechsel", () => {
    expect(isoWoche("2019-12-29")).toBe("2019-W52");
    expect(isoWoche("2019-12-31")).toBe("2020-W01");
    expect(isoWoche("2020-01-01")).toBe("2020-W01");
    expect(isoWoche("2020-01-05")).toBe("2020-W01");
    expect(isoWoche("2020-01-06")).toBe("2020-W02");

    expect(isoWoche("2020-12-31")).toBe("2020-W53");
    expect(isoWoche("2021-01-03")).toBe("2020-W53");
    expect(isoWoche("2021-01-04")).toBe("2021-W01");
  });

  // Ein 1. Januar, der selbst schon Woche 1 ist — der andere Ausgang derselben
  // Verzweigung.
  it("gibt einem 1. Januar die Woche 1, wenn er dort liegt", () => {
    expect(isoWoche("2026-01-01")).toBe("2026-W01");
  });

  // Jahre mit 53 Wochen kommen vor; die 53 abzuschneiden würde einen Tag still
  // in die Woche davor legen.
  it("kennt die 53. Woche", () => {
    expect(isoWoche("2027-01-03")).toBe("2026-W53");
  });

  // Der Zweck des Moduls: der Schlüssel muss beim Steuerungs-Store durchgehen.
  // Geprüft gegen dessen eigene Invariante (isValidKw, ^\d{4}-W\d{2}$) statt gegen
  // eine hier abgeschriebene Kopie davon — eine Kopie könnte auseinanderlaufen,
  // und ein einstelliges „2026-W7" flöge erst zur Laufzeit auf.
  it("liefert über Jahre hinweg nur Schlüssel, die der Steuerungs-Store annimmt", () => {
    const ungueltig = tageVon("2019-12-01", "2027-01-31")
      .map(isoWoche)
      .filter((kw) => !isValidKw(kw));

    expect(ungueltig).toEqual([]);
  });

  // Ein Datum, das kein Datum ist, darf nicht als Schlüssel durchrutschen: ein
  // stiller „NaN-WNaN" verbände einen Tag mit gar keinem oder — schlimmer — mit
  // dem falschen Wocheneintrag. Lieber sofort laut.
  it("wirft bei einem Datum, das keines ist", () => {
    expect(() => isoWoche("13.06.2026")).toThrow();
    expect(() => isoWoche("2026-13-45")).toThrow();
    expect(() => isoWoche("")).toThrow();
  });
});

// Die Umkehrung: aus dem Wochen-Key die sieben Kalendertage zurückrechnen.
// Gebraucht von der Steuerungs-Brücke (Issue #28), die für den
// Körperdaten-Streifen einer Steuerungs-Woche genau deren sieben Tage braucht,
// nicht die ganze Archiv-Historie.
describe("wochenZeitraum", () => {
  it("gibt der Woche 2026-W24 genau den Montag bis Sonntag, die isoWoche ihr zuordnet", () => {
    expect(wochenZeitraum("2026-W24")).toEqual({
      von: "2026-06-08",
      bis: "2026-06-14",
    });
  });

  it("führt eine Woche über den Jahreswechsel als einen zusammenhängenden Sieben-Tage-Block", () => {
    // Dieselben Tage, die isoWoche oben der 2020-W01 zuordnet.
    expect(wochenZeitraum("2020-W01")).toEqual({
      von: "2019-12-30",
      bis: "2020-01-05",
    });
  });

  it("kennt die 53. Woche", () => {
    const { von, bis } = wochenZeitraum("2026-W53");
    expect(isoWoche(von)).toBe("2026-W53");
    expect(isoWoche(bis)).toBe("2026-W53");
  });

  it("liefert für jede Woche genau die sieben Tage, die isoWoche wieder auf sie zurückrechnet", () => {
    // Rundreise über zwei Jahreswechsel: jede in diesem Fenster vorkommende
    // Woche muss aus wochenZeitraum exakt sieben zusammenhängende Tage liefern,
    // die alle wieder auf denselben Schlüssel zurückführen.
    const alleTage: string[] = [];
    for (
      const d = new Date("2019-12-01T00:00:00Z");
      d <= new Date("2027-01-31T00:00:00Z");
      d.setUTCDate(d.getUTCDate() + 1)
    ) {
      alleTage.push(d.toISOString().slice(0, 10));
    }

    const wochen = new Set(alleTage.map(isoWoche));
    for (const kw of wochen) {
      const { von, bis } = wochenZeitraum(kw);
      const tage: string[] = [];
      for (
        const d = new Date(`${von}T00:00:00Z`);
        d <= new Date(`${bis}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 1)
      ) {
        tage.push(d.toISOString().slice(0, 10));
      }

      expect(tage).toHaveLength(7);
      expect(tage.every((t) => isoWoche(t) === kw)).toBe(true);
    }
  });

  it("wirft bei einem Wochen-Key, der keiner ist", () => {
    expect(() => wochenZeitraum("2026-6")).toThrow();
    expect(() => wochenZeitraum("")).toThrow();
  });
});

describe("wochenTage", () => {
  it("liefert die sieben Tage der Woche, Montag zuerst, auch über den Jahreswechsel", () => {
    expect(wochenTage("2020-W53")).toEqual([
      "2020-12-28", "2020-12-29", "2020-12-30", "2020-12-31",
      "2021-01-01", "2021-01-02", "2021-01-03",
    ]);
  });
});

describe("tageVor", () => {
  it("rechnet Kalendertage zurück, über Monats- und Jahresgrenzen", () => {
    expect(tageVor("2026-12-10", 14)).toBe("2026-11-26");
    expect(tageVor("2027-01-05", 14)).toBe("2026-12-22");
    expect(tageVor("2024-03-01", 1)).toBe("2024-02-29");
  });
});

describe("wochenAbstand", () => {
  it("zählt die Wochen zwischen zwei Kalenderwochen, auch über ein Jahr mit 53 Wochen", () => {
    expect(wochenAbstand("2026-W49", "2026-W49")).toBe(0);
    expect(wochenAbstand("2026-W49", "2026-W52")).toBe(3);
    // 2026 hat eine W53: W50, 51, 52, 53, dann 2027-W01.
    expect(wochenAbstand("2026-W50", "2027-W01")).toBe(4);
    expect(wochenAbstand("2027-W01", "2026-W50")).toBe(-4);
  });
});

describe("istKalenderwoche", () => {
  it("nimmt Wochen an, die es im Jahr gibt", () => {
    expect(istKalenderwoche("2026-W01")).toBe(true);
    expect(istKalenderwoche("2026-W25")).toBe(true);
    expect(istKalenderwoche("2026-W52")).toBe(true);
  });

  it("lehnt Woche 00 und Wochen über 53 ab", () => {
    expect(istKalenderwoche("2026-W00")).toBe(false);
    expect(istKalenderwoche("2026-W54")).toBe(false);
    expect(istKalenderwoche("2026-W99")).toBe(false);
  });

  // 2026 hat 53 ISO-Wochen (der 1. Januar ist ein Donnerstag), 2025 und 2027 haben 52.
  it("nimmt W53 nur in Jahren mit 53 Wochen an", () => {
    expect(istKalenderwoche("2026-W53")).toBe(true);
    expect(istKalenderwoche("2020-W53")).toBe(true);
    expect(istKalenderwoche("2025-W53")).toBe(false);
    expect(istKalenderwoche("2027-W53")).toBe(false);
  });

  it("lehnt abweichende Formen ab", () => {
    for (const bad of ["2026-25", "KW25", "2026-W5", "2026-w25", "26-W25", "", "2026-W25 "]) {
      expect(istKalenderwoche(bad)).toBe(false);
    }
  });

  it("stimmt mit isoWoche überein: jede errechnete Woche ist gültig", () => {
    for (const tag of tageVon("2019-12-01", "2027-01-31")) {
      expect(istKalenderwoche(isoWoche(tag))).toBe(true);
    }
  });
});

describe("wochenZeitraum bei ungültiger Woche", () => {
  it("wirft bei W99, W00 und W53 in einem Jahr mit 52 Wochen", () => {
    expect(() => wochenZeitraum("2026-W99")).toThrow();
    expect(() => wochenZeitraum("2026-W00")).toThrow();
    expect(() => wochenZeitraum("2027-W53")).toThrow();
  });
});
