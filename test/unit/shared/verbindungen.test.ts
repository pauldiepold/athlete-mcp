import { describe, it, expect } from "vitest";

import { GarminKeyFehlt, GarminTokenQuelle } from "~~/shared/garmin/garminZugang";

import {
  beobachte,
  FEHLER_MELDUNG,
  istVerbunden,
  leseVerbindungen,
  meldeErfolg,
  meldeFehler,
  speichereFinalSurge,
  speichereGarmin,
  verbindungsZustand,
} from "~~/shared/verbindungen";

/**
 * Ein Fake-KV über einer Map, mit `list`-Pagination — dieselbe Bauart wie im
 * Cron-Test.
 *
 * `list` bleibt drin, obwohl `leseVerbindungen` es nicht mehr benutzt: Genau das ist
 * hier zu prüfen (siehe „ohne `kv.list`"), und der echte Index hinkt einem frischen
 * `put` hinterher.
 */
function fakeKv(inhalt: Record<string, string> = {}, seitengroesse = 1000) {
  const daten = new Map(Object.entries(inhalt));
  const kv = {
    async get(key: string) {
      return daten.get(key) ?? null;
    },
    async put(key: string, value: string) {
      daten.set(key, value);
    },
    async delete(key: string) {
      daten.delete(key);
    },
    async list({ prefix = "", cursor }: { prefix?: string; cursor?: string } = {}) {
      const passend = [...daten.keys()].filter((n) => n.startsWith(prefix)).sort();
      const ab = cursor ? Number(cursor) : 0;
      const seite = passend.slice(ab, ab + seitengroesse);
      const bis = ab + seite.length;
      return {
        keys: seite.map((name) => ({ name })),
        list_complete: bis >= passend.length,
        cursor: String(bis),
      };
    },
  };
  return { kv: kv as unknown as KVNamespace, daten };
}

/** Ein Garmin-Zugang mit Key, der noch lange gilt. */
const ZUGANG = JSON.stringify({
  key: "key-123",
  ablauf: "2099-01-01T00:00:00.000Z",
  token: null,
  token_ablauf: null,
});

/** Nur die Aussage, auf die es ankommt — der Rest der Verbindung ist Anzeige-Material. */
function zustaende(verbindungen: { quelle: string; zustand: string }[]) {
  return Object.fromEntries(verbindungen.map((v) => [v.quelle, v.zustand]));
}

describe("verbindungsZustand", () => {
  it("meldet beide Quellen als fehlend, wenn nichts verbunden ist", () => {
    expect(zustaende(verbindungsZustand("paul", []))).toEqual({
      finalsurge: "fehlt",
      garmin: "fehlt",
    });
  });

  it("meldet nur Garmin als verbunden, wenn nur Garmin eingerichtet ist", () => {
    const keys = ["user:paul:garmin", "user:paul:garmin:erstbefuellung"];

    expect(zustaende(verbindungsZustand("paul", keys))).toEqual({
      finalsurge: "fehlt",
      garmin: "verbunden",
    });
  });

  it("hält den Session-Cache nicht für eine Final-Surge-Verbindung", () => {
    // `user:paul:finalsurge:session` beginnt mit dem Verbindungs-Key; ein
    // Präfix-Vergleich hätte hier „verbunden" gemeldet, ohne dass je Zugangsdaten
    // hinterlegt wurden.
    const keys = ["user:paul:finalsurge:session"];

    expect(zustaende(verbindungsZustand("paul", keys)).finalsurge).toBe("fehlt");
  });

  it("liest keine fremden Einträge als eigene Verbindung", () => {
    const keys = ["user:jonas:garmin", "user:jonas:finalsurge"];

    expect(zustaende(verbindungsZustand("paul", keys))).toEqual({
      finalsurge: "fehlt",
      garmin: "fehlt",
    });
  });

  it("macht aus einer verbundenen Quelle mit Marker eine kaputte", () => {
    const verbindungen = verbindungsZustand("paul", ["user:paul:garmin"], {
      garmin: { meldung: "Garmin hat die Anmeldung abgelehnt.", seit: "2026-08-06T05:00:00Z" },
    });

    expect(zustaende(verbindungen).garmin).toBe("kaputt");
    expect(verbindungen.find((v) => v.quelle === "garmin")).toMatchObject({
      meldung: "Garmin hat die Anmeldung abgelehnt.",
      seit: "2026-08-06T05:00:00Z",
    });
  });

  it("ignoriert einen Marker ohne Eintrag — nicht eingerichtet ist nicht kaputt", () => {
    const verbindungen = verbindungsZustand("paul", [], {
      garmin: { meldung: "irgendwas von früher", seit: "2026-01-01T00:00:00Z" },
    });

    expect(zustaende(verbindungen).garmin).toBe("fehlt");
    expect(verbindungen.find((v) => v.quelle === "garmin")?.meldung).toBeNull();
  });

  it("macht aus einem abgelaufenen Garmin-Key eine kaputte Verbindung, auch ohne Marker", () => {
    const verbindungen = verbindungsZustand("paul", ["user:paul:garmin"], {}, {
      ablauf: "2026-11-01T00:00:00.000Z",
      jetzt: new Date("2026-11-29T12:00:00Z"),
    });

    const garmin = verbindungen.find((v) => v.quelle === "garmin")!;
    expect(garmin.zustand).toBe("kaputt");
    expect(garmin.meldung).toContain("01.11.2026 abgelaufen");
    expect(garmin.ablauf).toBe("2026-11-01T00:00:00.000Z");
  });

  it("reicht das Ablaufdatum eines gültigen Keys durch, bei Final Surge keins", () => {
    const verbindungen = verbindungsZustand("paul", ["user:paul:garmin", "user:paul:finalsurge"], {}, {
      ablauf: "2026-12-10T00:00:00.000Z",
      jetzt: new Date("2026-11-29T12:00:00Z"),
    });

    expect(verbindungen.map((v) => [v.quelle, v.zustand, v.ablauf])).toEqual([
      ["finalsurge", "verbunden", null],
      ["garmin", "verbunden", "2026-12-10T00:00:00.000Z"],
    ]);
  });

  it("liefert die Quellen in stabiler Reihenfolge, jede genau einmal", () => {
    expect(verbindungsZustand("paul", []).map((v) => v.quelle)).toEqual([
      "finalsurge",
      "garmin",
    ]);
  });
});

describe("leseVerbindungen", () => {
  it("setzt Einträge und Marker aus dem KV zusammen", async () => {
    const { kv } = fakeKv({
      "user:paul:finalsurge": "{}",
      "user:paul:garmin": ZUGANG,
      "user:paul:garmin:fehler": JSON.stringify({
        meldung: "Garmin antwortet nicht mehr.",
        seit: "2026-08-06T05:00:00Z",
      }),
    });

    expect(zustaende(await leseVerbindungen(kv, "paul"))).toEqual({
      finalsurge: "verbunden",
      garmin: "kaputt",
    });
  });

  it("übersteht einen unlesbaren Marker, statt den Zustand zu kippen", async () => {
    const { kv } = fakeKv({
      "user:paul:garmin": ZUGANG,
      "user:paul:garmin:fehler": "kein JSON",
    });

    expect(zustaende(await leseVerbindungen(kv, "paul")).garmin).toBe("verbunden");
  });

  it("meldet eine gerade geschriebene Verbindung, auch wenn kv.list sie noch nicht kennt", async () => {
    // Der Listen-Index ist *eventually consistent*: Nach `speichereFinalSurge` steht
    // der Eintrag da, im Index aber noch nicht. Genau in dieser Sekunde fragt die
    // Oberfläche nach — und zeigte den Schritt sonst bis zum Neuladen als offen.
    const { kv } = fakeKv({ "user:paul:garmin": ZUGANG });
    const kvMitHinkendemIndex = {
      ...kv,
      list: async () => ({ keys: [], list_complete: true, cursor: "0" }),
    } as unknown as KVNamespace;

    await speichereFinalSurge(kvMitHinkendemIndex, "paul", {
      email: "paul@example.com",
      password: "geheim",
    });

    expect(zustaende(await leseVerbindungen(kvMitHinkendemIndex, "paul"))).toEqual({
      finalsurge: "verbunden",
      garmin: "verbunden",
    });
  });
});

describe("istVerbunden", () => {
  it("hält ein DI-Bündel von vor der Personal API nicht für eine Garmin-Verbindung", async () => {
    const { kv } = fakeKv({
      "user:paul:garmin": JSON.stringify({ di_token: "t", di_refresh_token: "r", di_client_id: "c" }),
    });

    expect(await istVerbunden(kv, "paul", "garmin")).toBe(false);
    expect(zustaende(await leseVerbindungen(kv, "paul")).garmin).toBe("fehlt");
  });

  it("merkt sich beim DI-Bündel, dass hier ein Login von vor dem Umstieg liegt", async () => {
    // Issue #82: Die Einstellungen erklären einem Bestandsathleten, warum er neu
    // verbinden muss — es gibt keine Rundmail, die es ihm sonst sagte.
    const { kv } = fakeKv({
      "user:paul:garmin": JSON.stringify({ di_token: "t", di_refresh_token: "r", di_client_id: "c" }),
    });

    const garmin = (await leseVerbindungen(kv, "paul")).find((v) => v.quelle === "garmin")!;

    expect(garmin.zustand).toBe("fehlt");
    expect(garmin.vorUmstieg).toBe(true);
  });

  it.each([
    ["ohne Eintrag", {}],
    ["mit Key", { "user:paul:garmin": ZUGANG }],
  ])("kennt %s keinen Login von vor dem Umstieg", async (_fall, inhalt) => {
    const verbindungen = await leseVerbindungen(fakeKv(inhalt).kv, "paul");

    expect(verbindungen.map((v) => v.vorUmstieg)).toEqual([false, false]);
  });

  it("erkennt eine eingerichtete Quelle und eine fehlende", async () => {
    const { kv } = fakeKv({ "user:paul:garmin": ZUGANG });

    expect(await istVerbunden(kv, "paul", "garmin")).toBe(true);
    expect(await istVerbunden(kv, "paul", "finalsurge")).toBe(false);
  });

  it("bleibt trotz Fehler-Marker verbunden — benutzt wird sie trotzdem", async () => {
    const { kv } = fakeKv({ "user:paul:garmin": ZUGANG });
    await meldeFehler(kv, "paul", "garmin", "kaputt");

    expect(await istVerbunden(kv, "paul", "garmin")).toBe(true);
  });

  // Issue #79: Oberfläche und Tools dürfen über denselben Eintrag nicht verschieden
  // urteilen — sonst zeigt die eine „verbunden", während die andere „kein Key" sagt.
  it.each([
    ["ohne ablauf", { key: "key-123", token: null, token_ablauf: null }],
    ["mit leerem ablauf", { key: "key-123", ablauf: "", token: null, token_ablauf: null }],
    ["mit unlesbarem ablauf", { key: "key-123", ablauf: "bald", token: null, token_ablauf: null }],
  ])("behandelt einen Key %s überall als nicht verbunden", async (_fall, eintrag) => {
    const { kv } = fakeKv({ "user:paul:garmin": JSON.stringify(eintrag) });
    const tausche = async () => ({ token: "t", token_ablauf: "2099-01-01T00:00:00.000Z" });

    expect(await istVerbunden(kv, "paul", "garmin")).toBe(false);
    expect(zustaende(await leseVerbindungen(kv, "paul")).garmin).toBe("fehlt");
    await expect(new GarminTokenQuelle(kv, "paul", tausche).token()).rejects.toBeInstanceOf(
      GarminKeyFehlt,
    );
  });
});

describe("beobachte", () => {
  it("löscht den Marker nach einem geglückten Aufruf", async () => {
    const { kv, daten } = fakeKv({ "user:paul:garmin": ZUGANG });
    await meldeFehler(kv, "paul", "garmin", "von gestern");

    const ergebnis = await beobachte(kv, "paul", "garmin", async () => 42);

    expect(ergebnis).toBe(42);
    expect(daten.has("user:paul:garmin:fehler")).toBe(false);
  });

  it("setzt den Marker bei einem gescheiterten Aufruf und lässt den Fehler weiterfliegen", async () => {
    const { kv, daten } = fakeKv({ "user:paul:garmin": ZUGANG });

    await expect(
      beobachte(kv, "paul", "garmin", async () => {
        throw new Error("Kein Garmin-Token-Bündel im KV: user:paul:garmin");
      }),
    ).rejects.toThrow("Kein Garmin-Token-Bündel");

    const marker = JSON.parse(daten.get("user:paul:garmin:fehler")!);
    expect(marker.meldung).toBe(FEHLER_MELDUNG.garmin);
    expect(marker.seit).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("trägt die rohe Fehlermeldung nicht in den Marker — der wird angezeigt", async () => {
    const { kv, daten } = fakeKv({ "user:paul:finalsurge": "{}" });

    await expect(
      beobachte(kv, "paul", "finalsurge", async () => {
        throw new Error("Keine Final-Surge-Creds im KV: user:paul:finalsurge");
      }),
    ).rejects.toThrow();

    expect(daten.get("user:paul:finalsurge:fehler")).not.toContain("user:paul");
  });

  it("meldet Erfolg, ohne dass vorher ein Marker lag", async () => {
    const { kv, daten } = fakeKv({ "user:paul:garmin": ZUGANG });

    await beobachte(kv, "paul", "garmin", async () => "ok");

    expect(daten.has("user:paul:garmin:fehler")).toBe(false);
  });
});

describe("meldeErfolg", () => {
  it("löscht einen gesetzten Marker", async () => {
    const { kv, daten } = fakeKv({ "user:paul:garmin": ZUGANG });
    await meldeFehler(kv, "paul", "garmin", "kaputt");

    await meldeErfolg(kv, "paul", "garmin");

    expect(daten.has("user:paul:garmin:fehler")).toBe(false);
  });

  it("schreibt nichts, wenn gar kein Marker gesetzt ist", async () => {
    // Issue #81: Parallele Tool-Aufrufe löschten sonst alle denselben Schlüssel, und
    // KV antwortet auf zu viele Writes je Sekunde mit 429.
    const { kv } = fakeKv({ "user:paul:garmin": ZUGANG });
    kv.delete = async () => {
      throw new Error("KV PUT failed: 429 Too Many Requests");
    };

    await expect(meldeErfolg(kv, "paul", "garmin")).resolves.toBeUndefined();
  });
});

describe("speichereFinalSurge", () => {
  it("legt die Zugangsdaten ab und wirft die gecachte Session weg", async () => {
    const { kv, daten } = fakeKv({ "user:paul:finalsurge:session": "{alt}" });
    await meldeFehler(kv, "paul", "finalsurge", "altes Passwort");

    await speichereFinalSurge(kv, "paul", { email: "a@b.de", password: "geheim" });

    expect(JSON.parse(daten.get("user:paul:finalsurge")!)).toEqual({
      email: "a@b.de",
      password: "geheim",
    });
    expect(daten.has("user:paul:finalsurge:session")).toBe(false);
    expect(daten.has("user:paul:finalsurge:fehler")).toBe(false);
  });
});

describe("speichereGarmin", () => {
  it("legt genau die vier Felder des Zugangs ab und räumt Reste des alten Logins weg", async () => {
    const { kv, daten } = fakeKv({
      "user:paul:garmin:profile": JSON.stringify({ display_name: "paul-garmin" }),
    });
    await meldeFehler(kv, "paul", "garmin", "alter Key");

    await speichereGarmin(kv, "paul", {
      key: "key-123",
      ablauf: "2027-02-27T12:00:00.000Z",
      token: "jwt",
      token_ablauf: "2026-11-30T12:00:00.000Z",
      // Ein Aufrufer, der versehentlich mehr durchreicht, als der Zugang kennt.
      password: "darf-nie-im-kv-landen",
    } as never);

    expect(JSON.parse(daten.get("user:paul:garmin")!)).toEqual({
      key: "key-123",
      ablauf: "2027-02-27T12:00:00.000Z",
      token: "jwt",
      token_ablauf: "2026-11-30T12:00:00.000Z",
    });
    expect(daten.has("user:paul:garmin:profile")).toBe(false);
    expect(daten.has("user:paul:garmin:fehler")).toBe(false);
  });
});
