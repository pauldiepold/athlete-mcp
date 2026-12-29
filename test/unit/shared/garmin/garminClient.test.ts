import { afterEach, describe, expect, it, vi } from "vitest";

import { DAILIES, HRV, SCHLAF, VO2MAX } from "../../../helpers/garmin/personalApiAntworten";
import { GarminClient } from "~~/shared/garmin/garminClient";
import { GarminKeyUngueltig } from "~~/shared/garmin/garminZugang";
import type { TokenQuelle } from "~~/shared/garmin/garminZugang";

/** Token-Quelle, die mitzählt, wie oft sie erzwungen neu tauschen sollte. */
function tokenQuelle(tokens = ["t1", "t2"]) {
  let i = 0;
  const erzwungen: boolean[] = [];
  const quelle: TokenQuelle = {
    async token({ erzwingen = false } = {}) {
      erzwungen.push(erzwingen);
      if (erzwingen) i++;
      return tokens[Math.min(i, tokens.length - 1)]!;
    },
  };
  return { quelle, erzwungen };
}

/** Routet fetch nach Pfad-Teilstring; Default 200 mit leerem Body. */
function routeFetch(
  routes: Record<string, unknown>,
  status: (url: string, auth: string) => number = () => 200,
) {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = input.toString();
    const auth = (init?.headers as Record<string, string>).Authorization ?? "";
    const code = status(url, auth);
    if (code !== 200) return new Response("", { status: code });
    const match = Object.keys(routes).find((frag) => url.includes(frag));
    return new Response(match ? JSON.stringify(routes[match]) : "", { status: 200 });
  });
}

const ROUTEN = {
  "/usersummary-service/v2/dailysummaries": DAILIES,
  "/sleep-service/sleep/dailySleepSummariesByDate": SCHLAF,
  "/hrv-service/hrv/daily/": HRV,
  "/metrics-service/metrics/maxmet/daily/": VO2MAX,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GarminClient.getKoerperdaten", () => {
  it("holt die vier Range-Endpunkte und packt ihre Hüllen aus", async () => {
    vi.stubGlobal("fetch", routeFetch(ROUTEN));

    const raw = await new GarminClient(tokenQuelle().quelle).getKoerperdaten(
      "2026-03-02",
      "2026-03-03",
    );

    expect(raw).toEqual({
      dailies: DAILIES.data,
      schlaf: SCHLAF,
      hrv: HRV.hrvSummaries,
      vo2max: VO2MAX,
    });
  });

  it("fragt nacheinander mit Bearer-Token und dem Zeitraum in Query bzw. Pfad", async () => {
    const fetchMock = routeFetch(ROUTEN);
    vi.stubGlobal("fetch", fetchMock);

    await new GarminClient(tokenQuelle().quelle, "https://garmin.test").getKoerperdaten(
      "2026-03-01",
      "2026-03-31",
    );

    const urls = fetchMock.mock.calls.map(([u]) => u.toString());
    expect(urls).toEqual([
      "https://garmin.test/usersummary-service/v2/dailysummaries?startDate=2026-03-01&endDate=2026-03-31",
      "https://garmin.test/sleep-service/sleep/dailySleepSummariesByDate?startDate=2026-03-01&endDate=2026-03-31",
      "https://garmin.test/hrv-service/hrv/daily/2026-03-01/2026-03-31",
      "https://garmin.test/metrics-service/metrics/maxmet/daily/2026-03-01/2026-03-31",
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer t1");
    }
  });

  it("macht aus leeren Antworten (204) leere Listen statt eines Fehlers", async () => {
    vi.stubGlobal("fetch", routeFetch({}));

    const raw = await new GarminClient(tokenQuelle().quelle).getKoerperdaten(
      "2026-03-02",
      "2026-03-02",
    );

    expect(raw).toEqual({ dailies: [], schlaf: [], hrv: [], vo2max: [] });
  });

  it("weist Zeiträume über 31 Tage ab, bevor es anruft", async () => {
    const fetchMock = routeFetch(ROUTEN);
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      new GarminClient(tokenQuelle().quelle).getKoerperdaten("2026-03-01", "2026-04-01"),
    ).rejects.toThrow("32 Tage");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lässt den Zeitraum bei einem HTTP-Fehler scheitern", async () => {
    vi.stubGlobal(
      "fetch",
      routeFetch(ROUTEN, (url) => (url.includes("/hrv-service/") ? 500 : 200)),
    );

    await expect(
      new GarminClient(tokenQuelle().quelle).getKoerperdaten("2026-03-02", "2026-03-02"),
    ).rejects.toThrow("HTTP 500");
  });

  it("tauscht bei einem 401 genau einmal neu und wiederholt mit dem frischen Token", async () => {
    const { quelle, erzwungen } = tokenQuelle(["alt", "neu"]);
    vi.stubGlobal(
      "fetch",
      routeFetch(ROUTEN, (_url, auth) => (auth === "Bearer alt" ? 401 : 200)),
    );

    const raw = await new GarminClient(quelle).getKoerperdaten("2026-03-02", "2026-03-02");

    expect(raw.dailies).toEqual(DAILIES.data);
    expect(erzwungen.filter(Boolean)).toHaveLength(1);
  });

  it("hält den Key für ungültig, wenn auch das frische Token ein 401 bekommt", async () => {
    vi.stubGlobal("fetch", routeFetch(ROUTEN, () => 401));

    await expect(
      new GarminClient(tokenQuelle().quelle).getKoerperdaten("2026-03-02", "2026-03-02"),
    ).rejects.toBeInstanceOf(GarminKeyUngueltig);
  });
});

describe("GarminClient: Aktivitäten", () => {
  it("blättert die Suche in Seiten zu 100 durch, bis eine Seite nicht mehr voll ist", async () => {
    const seite = (von: number, anzahl: number) =>
      Array.from({ length: anzahl }, (_, i) => ({ activityId: von + i }));
    const fetchMock = vi.fn(async (input: string | URL) => {
      const start = Number(new URL(input.toString()).searchParams.get("start"));
      return new Response(JSON.stringify(start === 0 ? seite(0, 100) : seite(100, 7)));
    });
    vi.stubGlobal("fetch", fetchMock);

    const treffer = await new GarminClient(tokenQuelle().quelle, "https://garmin.test")
      .sucheAktivitaeten("2026-03-01", "2026-03-31");

    expect(treffer).toHaveLength(107);
    expect(fetchMock.mock.calls.map(([u]) => u.toString())).toEqual([
      "https://garmin.test/activitylist-service/activities/search/activities?startDate=2026-03-01&endDate=2026-03-31&limit=100&start=0",
      "https://garmin.test/activitylist-service/activities/search/activities?startDate=2026-03-01&endDate=2026-03-31&limit=100&start=100",
    ]);
  });

  it("liefert eine leere Suche (204) als leere Liste", async () => {
    vi.stubGlobal("fetch", routeFetch({}));

    expect(
      await new GarminClient(tokenQuelle().quelle).sucheAktivitaeten("2026-03-01", "2026-03-01"),
    ).toEqual([]);
  });

  it("holt das Detail als rohen Text, damit es unverändert archiviert werden kann", async () => {
    const roh = '{"activityId": 7,  "summaryDTO": {}}';
    vi.stubGlobal("fetch", vi.fn(async () => new Response(roh)));

    expect(await new GarminClient(tokenQuelle().quelle).getAktivitaetDetail(7)).toBe(roh);
  });

  it("holt das FIT-ZIP als Bytes, auch nach einem Neu-Tausch", async () => {
    const { quelle } = tokenQuelle(["alt", "neu"]);
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>).Authorization;
      if (auth === "Bearer alt") return new Response("", { status: 401 });
      return new Response(new Uint8Array([0x50, 0x4b, 3, 4]));
    });
    vi.stubGlobal("fetch", fetchMock);

    const zip = await new GarminClient(quelle, "https://garmin.test").getAktivitaetFit(7);

    expect(Array.from(zip)).toEqual([0x50, 0x4b, 3, 4]);
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url.toString()).toBe("https://garmin.test/download-service/files/activity/7");
    // Mit `Accept: application/json` antwortet Garmin hier 406.
    expect((init?.headers as Record<string, string>).Accept).toBe("*/*");
  });

  it("lässt einen gescheiterten Download scheitern", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));

    await expect(new GarminClient(tokenQuelle().quelle).getAktivitaetFit(7)).rejects.toThrow("HTTP 500");
  });
});
