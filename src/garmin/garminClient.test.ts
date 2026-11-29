import { afterEach, describe, expect, it, vi } from "vitest";

import { DAILIES, HRV, SCHLAF, VO2MAX } from "./fixtures/personalApiAntworten.js";
import { GarminClient } from "./garminClient.js";
import { GarminKeyUngueltig } from "./garminZugang.js";
import type { TokenQuelle } from "./garminZugang.js";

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
