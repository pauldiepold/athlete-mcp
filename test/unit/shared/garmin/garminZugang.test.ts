import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GarminKeyFehlt,
  GarminKeyUngueltig,
  GarminTokenQuelle,
  jwtAblauf,
  leseGarminZugang,
  tauscheToken,
} from "~~/shared/garmin/garminZugang";
import type { GarminZugang } from "~~/shared/garmin/garminZugang";
import {
  ablaufHinweisFaellig,
  berechneAblauf,
  istAbgelaufen,
  keyAbgelaufenAm,
  keyLaeuftAb,
  tageBisAblauf,
} from "~~/shared/garmin/keyAblauf";

/** Ein unsigniertes JWT mit dem gegebenen `exp` — mehr liest der Code nicht. */
function jwt(exp: number): string {
  const teil = (o: object) =>
    btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${teil({ alg: "none" })}.${teil({ exp })}.signatur`;
}

function fakeKv(start: Record<string, string> = {}) {
  const inhalt = new Map(Object.entries(start));
  const kv = {
    async get(key: string) {
      return inhalt.get(key) ?? null;
    },
    async put(key: string, wert: string) {
      inhalt.set(key, wert);
    },
    async delete(key: string) {
      inhalt.delete(key);
    },
  };
  return Object.assign(kv as unknown as KVNamespace, { inhalt });
}

const JETZT = new Date("2026-11-29T12:00:00Z");
const sekunden = (d: Date) => Math.floor(d.getTime() / 1000);

function zugang(teil: Partial<GarminZugang> = {}): GarminZugang {
  return {
    key: "key-123",
    ablauf: "2027-02-27T12:00:00.000Z",
    token: null,
    token_ablauf: null,
    ...teil,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("leseGarminZugang", () => {
  it("liest den Eintrag mit Key", async () => {
    const kv = fakeKv({ "user:paul:garmin": JSON.stringify(zugang()) });
    expect(await leseGarminZugang(kv, "paul")).toEqual(zugang());
  });

  it("hält ein DI-Bündel von vor dem Umstieg für keinen Zugang (harter Schnitt)", async () => {
    const kv = fakeKv({
      "user:paul:garmin": JSON.stringify({
        di_token: "a",
        di_refresh_token: "b",
        di_client_id: "c",
      }),
    });
    expect(await leseGarminZugang(kv, "paul")).toBeNull();
  });

  it("gibt null ohne Eintrag und bei Unlesbarem", async () => {
    expect(await leseGarminZugang(fakeKv(), "paul")).toBeNull();
    expect(
      await leseGarminZugang(fakeKv({ "user:paul:garmin": "{kaputt" }), "paul"),
    ).toBeNull();
  });
});

describe("tauscheToken", () => {
  it("schickt den Key als ApiKey und liest das JWT im Klartext samt exp", async () => {
    const token = jwt(sekunden(JETZT) + 86_400);
    const fetchMock = vi.fn(async () => new Response(`${token}\n`, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const ergebnis = await tauscheToken("key-123", "https://garmin.test");

    expect(ergebnis).toEqual({
      token,
      token_ablauf: new Date((sekunden(JETZT) + 86_400) * 1000).toISOString(),
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      "https://garmin.test/personalapitoken-service/personal-api/personal-api-key/token",
    );
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("ApiKey key-123");
  });

  it("toleriert ein JWT in Anführungszeichen", async () => {
    const token = jwt(sekunden(JETZT) + 60);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(`"${token}"`)));
    expect((await tauscheToken("k")).token).toBe(token);
  });

  it("wirft GarminKeyUngueltig bei 401 und 403", async () => {
    for (const status of [401, 403]) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status })));
      await expect(tauscheToken("k")).rejects.toBeInstanceOf(GarminKeyUngueltig);
    }
  });

  it("wirft einen gewöhnlichen Fehler bei einer Störung bei Garmin", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    const fehler = await tauscheToken("k").catch((e: unknown) => e);
    expect(fehler).toBeInstanceOf(Error);
    expect(fehler).not.toBeInstanceOf(GarminKeyUngueltig);
  });

  it("wirft, wenn die Antwort kein lesbares JWT ist", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>")));
    await expect(tauscheToken("k")).rejects.toThrow("JWT");
  });
});

describe("jwtAblauf", () => {
  it("liefert null ohne exp oder bei Unsinn", () => {
    expect(jwtAblauf("kein.jwt")).toBeNull();
    expect(jwtAblauf("nur-ein-teil")).toBeNull();
  });
});

describe("GarminTokenQuelle", () => {
  const tausch = (token: string, inStunden: number) =>
    vi.fn(async () => ({
      token,
      token_ablauf: new Date(JETZT.getTime() + inStunden * 3_600_000).toISOString(),
    }));

  it("tauscht beim ersten Bedarf und legt das Token im Zugang ab", async () => {
    const kv = fakeKv({ "user:paul:garmin": JSON.stringify(zugang()) });
    const tausche = tausch("neu", 24);

    const token = await new GarminTokenQuelle(kv, "paul", tausche, () => JETZT).token();

    expect(token).toBe("neu");
    expect(tausche).toHaveBeenCalledWith("key-123");
    const gespeichert = JSON.parse(kv.inhalt.get("user:paul:garmin")!);
    expect(gespeichert).toMatchObject({ key: "key-123", token: "neu" });
  });

  it("benutzt das frische Token auch dann, wenn das Zurückschreiben scheitert", async () => {
    // Issue #81: Zwei parallele Tools tauschen gleichzeitig und schreiben denselben
    // Schlüssel — ein 429 von KV darf die geholten Daten nicht zum Fehler machen.
    const kv = fakeKv({ "user:paul:garmin": JSON.stringify(zugang()) });
    kv.put = async () => {
      throw new Error("KV PUT failed: 429 Too Many Requests");
    };

    const token = await new GarminTokenQuelle(kv, "paul", tausch("neu", 24), () => JETZT, () => {}).token();

    expect(token).toBe("neu");
  });

  it("nimmt ein Token mit mehr als einer Stunde Rest unverändert", async () => {
    const kv = fakeKv({
      "user:paul:garmin": JSON.stringify(
        zugang({
          token: "alt",
          token_ablauf: new Date(JETZT.getTime() + 2 * 3_600_000).toISOString(),
        }),
      ),
    });
    const tausche = tausch("neu", 24);

    expect(await new GarminTokenQuelle(kv, "paul", tausche, () => JETZT).token()).toBe("alt");
    expect(tausche).not.toHaveBeenCalled();
  });

  it("erneuert bei weniger als einer Stunde Rest", async () => {
    const kv = fakeKv({
      "user:paul:garmin": JSON.stringify(
        zugang({
          token: "alt",
          token_ablauf: new Date(JETZT.getTime() + 30 * 60_000).toISOString(),
        }),
      ),
    });

    expect(
      await new GarminTokenQuelle(kv, "paul", tausch("neu", 24), () => JETZT).token(),
    ).toBe("neu");
  });

  it("tauscht auf Verlangen neu, auch wenn das Token noch gilt", async () => {
    const kv = fakeKv({
      "user:paul:garmin": JSON.stringify(
        zugang({
          token: "alt",
          token_ablauf: new Date(JETZT.getTime() + 20 * 3_600_000).toISOString(),
        }),
      ),
    });

    const quelle = new GarminTokenQuelle(kv, "paul", tausch("neu", 24), () => JETZT);
    expect(await quelle.token({ erzwingen: true })).toBe("neu");
  });

  it("wirft GarminKeyFehlt ohne Zugang und bei abgelaufenem Key — ohne zu tauschen", async () => {
    const tausche = tausch("neu", 24);
    await expect(
      new GarminTokenQuelle(fakeKv(), "paul", tausche, () => JETZT).token(),
    ).rejects.toBeInstanceOf(GarminKeyFehlt);

    const abgelaufen = fakeKv({
      "user:paul:garmin": JSON.stringify(zugang({ ablauf: "2026-11-01T00:00:00Z" })),
    });
    await expect(
      new GarminTokenQuelle(abgelaufen, "paul", tausche, () => JETZT).token(),
    ).rejects.toBeInstanceOf(GarminKeyFehlt);
    expect(tausche).not.toHaveBeenCalled();
  });
});

describe("keyAblauf", () => {
  it("rechnet das Ablaufdatum aus der gewählten Laufzeit", () => {
    expect(berechneAblauf(90, JETZT)).toBe("2027-02-27T12:00:00.000Z");
  });

  it("zählt die Resttage aufgerundet", () => {
    expect(tageBisAblauf("2026-11-30T11:00:00Z", JETZT)).toBe(1);
    expect(tageBisAblauf("2026-12-13T12:00:00Z", JETZT)).toBe(14);
  });

  it("erinnert ab 14 Tagen vor Ablauf, aber nicht mehr nach Ablauf", () => {
    expect(ablaufHinweisFaellig("2026-12-14T12:00:00Z", JETZT)).toBe(false);
    expect(ablaufHinweisFaellig("2026-12-13T12:00:00Z", JETZT)).toBe(true);
    expect(ablaufHinweisFaellig("2026-11-29T11:00:00Z", JETZT)).toBe(false);
    expect(istAbgelaufen("2026-11-29T11:00:00Z", JETZT)).toBe(true);
  });

  it("hält ein unlesbares Datum für abgelaufen", () => {
    expect(istAbgelaufen("", JETZT)).toBe(true);
  });

  it("formuliert den Ablauf an einer Stelle, mit Tag und Tagen", () => {
    expect(keyAbgelaufenAm("2026-11-01T00:00:00.000Z")).toBe("am 01.11.2026 abgelaufen");
    expect(keyLaeuftAb("2026-12-13T12:00:00Z", JETZT)).toBe("läuft am 13.12.2026 ab (in 14 Tagen)");
    expect(keyLaeuftAb("2026-11-30T11:00:00Z", JETZT)).toBe("läuft am 30.11.2026 ab (in 1 Tag)");
  });
});
