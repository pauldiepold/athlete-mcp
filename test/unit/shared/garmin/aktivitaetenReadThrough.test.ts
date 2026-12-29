import { describe, expect, it } from "vitest";

import { importiereAktivitaeten } from "~~/shared/garmin/aktivitaetImport";
import { getAktivitaetenRange } from "~~/shared/garmin/aktivitaetenReadThrough";
import { garminAttrappe, speicherArchiv } from "../../../helpers/garmin/aktivitaetAttrappen";
import { AKTIVITAET_LAUF } from "../../../helpers/garmin/personalApiAntworten";

const ALT = { ...AKTIVITAET_LAUF, activityId: 2001, startTimeLocal: "2026-02-10 08:00:00" };
const GESTERN = { ...AKTIVITAET_LAUF, activityId: 2002, startTimeLocal: "2026-03-01 08:00:00" };
const HEUTE = "2026-03-02";

/** Read-Through gegen das Speicher-Archiv; `importiere` zählt mit, welche Stücke live gingen. */
function aufbau(treffer = [ALT, GESTERN], fitFehler: number[] = []) {
  const archiv = speicherArchiv();
  const quelle = garminAttrappe(treffer, fitFehler);
  const stuecke: string[] = [];
  const lies = (start: string, end: string) =>
    getAktivitaetenRange({
      store: archiv,
      importiere: (von, bis, tage) => {
        stuecke.push(`${von}–${bis}`);
        return importiereAktivitaeten({ quelle, store: archiv, userId: "paul", start: von, end: bis, tage, logFehler: () => {} });
      },
      userId: "paul",
      start,
      end,
      heute: HEUTE,
    });
  return { archiv, quelle, stuecke, lies };
}

/** Echter Import gegen das Speicher-Archiv; `budgets` hält fest, welches Budget je Stück ankam. */
function mitBudget() {
  const archiv = speicherArchiv();
  const quelle = garminAttrappe([GESTERN, ALT]);
  const budgets: number[] = [];
  const importiere = (von: string, bis: string, tage: string[], hoechstens: number) => {
    budgets.push(hoechstens);
    return importiereAktivitaeten({ quelle, store: archiv, userId: "paul", start: von, end: bis, tage, hoechstens });
  };
  return { archiv, quelle, budgets, importiere };
}

describe("getAktivitaetenRange", () => {
  it("holt nicht abgefragte Tage live und liest sie danach aus dem Archiv", async () => {
    const { lies, stuecke } = aufbau();

    const { aktivitaeten, hinweise } = await lies("2026-02-09", "2026-02-11");

    expect(aktivitaeten.map((a) => a.id)).toEqual([2001]);
    expect(hinweise).toEqual([]);
    expect(stuecke).toEqual(["2026-02-09–2026-02-11"]);
  });

  it("fragt abgefragte ältere Tage nicht noch einmal — auch nicht die ohne Aktivität", async () => {
    const { lies, stuecke } = aufbau();
    await lies("2026-02-09", "2026-02-11");
    stuecke.length = 0;

    await lies("2026-02-09", "2026-02-11");

    expect(stuecke).toEqual([]);
  });

  it("holt heute und gestern immer live, auch wenn sie schon abgefragt sind", async () => {
    const { lies, stuecke, quelle } = aufbau();
    await lies("2026-02-28", HEUTE);
    stuecke.length = 0;
    quelle.getAktivitaetFit.mockClear();

    const { aktivitaeten } = await lies("2026-02-28", HEUTE);

    expect(stuecke).toEqual(["2026-03-01–2026-03-02"]);
    expect(aktivitaeten.map((a) => a.id)).toEqual([2002]);
    // Die Aktivität von gestern ist schon im Archiv: Suche ja, Download nein.
    expect(quelle.getAktivitaetFit).not.toHaveBeenCalled();
  });

  it("liefert bei gescheiterter Suche das Archiv und einen Hinweis", async () => {
    const { lies, quelle } = aufbau();
    await lies("2026-02-28", HEUTE);
    quelle.sucheAktivitaeten.mockRejectedValue(new Error("HTTP 503"));

    const { aktivitaeten, hinweise } = await lies("2026-02-28", HEUTE);

    expect(aktivitaeten.map((a) => a.id)).toEqual([2002]);
    expect(hinweise).toHaveLength(1);
    expect(hinweise[0]).toContain("2026-03-01 und 2026-03-02");
    expect(hinweise[0]).toContain("fehlgeschlagen");
  });

  it("nennt eine Aktivität, deren Import scheiterte, beim Datum", async () => {
    const { lies, archiv } = aufbau([ALT], [2001]);

    const { aktivitaeten, hinweise } = await lies("2026-02-10", "2026-02-10");

    expect(aktivitaeten).toEqual([]);
    expect(hinweise).toEqual([
      expect.stringContaining("Aktivität vom 2026-02-10 (2001)"),
    ]);
    expect(archiv.tage.has("2026-02-10")).toBe(false);
  });

  it("sagt, wenn Aktivitäten aufgeschoben wurden, und dass ein erneuter Abruf sie holt", async () => {
    const archiv = speicherArchiv();

    const { hinweise, unvollstaendig } = await getAktivitaetenRange({
      store: archiv,
      importiere: async () => ({ gefunden: 30, importiert: 20, gescheitert: [], aufgeschoben: 10 }),
      userId: "paul",
      start: "2026-01-01",
      end: "2026-01-31",
      heute: HEUTE,
    });

    expect(hinweise).toEqual([expect.stringContaining("10 weitere Aktivitäten")]);
    expect(hinweise[0]).toContain("erneuter Abruf");
    expect(unvollstaendig).toBe(true);
  });

  it("sucht nicht weiter bei Garmin, sobald das Budget des Aufrufs aufgebraucht ist", async () => {
    // Issue #81: Ein Jahr offener Tage sind zwölf Stücke. Ist das Budget im jüngsten
    // verbraucht, kostete jede weitere Suche nur Subrequests und brächte nichts.
    const { archiv, quelle, budgets, importiere } = mitBudget();

    const { hinweise, unvollstaendig } = await getAktivitaetenRange({
      store: archiv,
      importiere,
      hoechstens: 1,
      userId: "paul",
      start: "2025-12-01",
      end: HEUTE,
      heute: HEUTE,
    });

    expect(quelle.sucheAktivitaeten).toHaveBeenCalledTimes(1);
    expect(budgets).toEqual([1]);
    expect(archiv.zeilen.has(2002)).toBe(true);
    expect(archiv.tage.has("2026-02-10")).toBe(false);
    expect(unvollstaendig).toBe(true);
    expect(hinweise).toEqual([expect.stringContaining("erneuter Abruf")]);
    // Das ältere Stück wurde nicht gesucht — ob dort etwas fehlt, weiß niemand.
    expect(hinweise[0]).toContain("möglicherweise");
  });

  it("gibt das Budget über die Stücke weiter, statt es je Stück neu anzufangen", async () => {
    const { archiv, budgets, importiere } = mitBudget();

    const { unvollstaendig } = await getAktivitaetenRange({
      store: archiv,
      importiere,
      hoechstens: 5,
      userId: "paul",
      start: "2026-01-20",
      end: HEUTE,
      heute: HEUTE,
    });

    // Zwei Stücke: im jüngeren eine Aktivität, also bleiben dem älteren vier.
    expect(budgets).toEqual([5, 4]);
    expect(unvollstaendig).toBe(false);
  });

  it("nennt die offenen Tage: nur die, deren Aktivitäten aufgeschoben wurden", async () => {
    const { archiv, importiere } = mitBudget();

    const { offeneTage } = await getAktivitaetenRange({
      store: archiv,
      importiere,
      hoechstens: 1,
      userId: "paul",
      start: "2026-01-30",
      end: HEUTE,
      heute: HEUTE,
    });

    // Gestern ist geholt; die Aktivität vom 10.2. blieb liegen, ihr Tag ist der einzige offene.
    expect(archiv.tage.has("2026-03-01")).toBe(true);
    expect(offeneTage).toEqual(["2026-02-10"]);
  });

  it("nennt alle Tage eines nicht gesuchten Stücks als offen", async () => {
    const { archiv, importiere } = mitBudget();

    const { offeneTage } = await getAktivitaetenRange({
      store: archiv,
      importiere,
      hoechstens: 1,
      userId: "paul",
      start: "2025-12-01",
      end: HEUTE,
      heute: HEUTE,
    });

    expect(offeneTage[0]).toBe("2025-12-01");
    expect(offeneTage).toContain("2026-02-10");
    expect(offeneTage).not.toContain("2026-03-01");
    expect(offeneTage).toEqual([...offeneTage].sort());
  });

  it("liefert keine offenen Tage, wenn nichts aufgeschoben wurde", async () => {
    const { lies } = aufbau();

    const { unvollstaendig, offeneTage } = await lies("2026-02-09", "2026-02-11");

    expect(unvollstaendig).toBe(false);
    expect(offeneTage).toEqual([]);
  });

  it("zählt Tage eines gescheiterten Stücks nicht als offen — dazu steht ein eigener Hinweis da", async () => {
    const archiv = speicherArchiv();

    const { offeneTage, hinweise } = await getAktivitaetenRange({
      store: archiv,
      importiere: async () => {
        throw new Error("Garmin down");
      },
      userId: "paul",
      start: "2026-02-09",
      end: "2026-02-11",
      heute: HEUTE,
    });

    expect(offeneTage).toEqual([]);
    expect(hinweise[0]).toContain("fehlgeschlagen");
  });
});
