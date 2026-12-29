import { describe, it, expect } from "vitest";
import {
  VERTRETUNG_DAUER_SEKUNDEN,
  beendeVertretung,
  leseVertretung,
  starteVertretung,
  vertretungKey,
} from "~~/shared/vertretung";
import { profilKey } from "~~/shared/identitaet";

/** Fake-KV über einer Map; merkt sich die TTL je Key, damit der Ablauf prüfbar ist. */
function fakeKv(entries: Record<string, string> = {}) {
  const store = new Map(Object.entries(entries));
  const ttl = new Map<string, number | undefined>();
  const kv = {
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string, opts?: { expirationTtl?: number }) {
      store.set(key, value);
      ttl.set(key, opts?.expirationTtl);
    },
    async delete(key: string) {
      store.delete(key);
    },
  } as unknown as KVNamespace;
  return { kv, store, ttl };
}

const LAVINIA_PROFIL = JSON.stringify({
  anzeigename: "Lavinia",
  email: "",
  provider: "google",
  sub: "s-lavinia",
});

const JETZT = new Date("2026-12-20T10:00:00.000Z");

describe("Vertretung", () => {
  it("startet für drei Stunden und ist danach lesbar", async () => {
    const { kv, ttl } = fakeKv({ [profilKey("lavinia")]: LAVINIA_PROFIL });

    const ergebnis = await starteVertretung(kv, "paul", "lavinia", JETZT);

    expect(ergebnis).toEqual({ athlet: "lavinia", bis: "2026-12-20T13:00:00.000Z" });
    expect(ttl.get(vertretungKey("paul"))).toBe(VERTRETUNG_DAUER_SEKUNDEN);
    expect(await leseVertretung(kv, "paul", JETZT)).toEqual(ergebnis);
  });

  it("ersetzt eine laufende Vertretung durch die neue", async () => {
    const { kv } = fakeKv({
      [profilKey("lavinia")]: LAVINIA_PROFIL,
      [profilKey("jonas")]: LAVINIA_PROFIL,
    });

    await starteVertretung(kv, "paul", "lavinia", JETZT);
    await starteVertretung(kv, "paul", "jonas", JETZT);

    expect((await leseVertretung(kv, "paul", JETZT))?.athlet).toBe("jonas");
  });

  it("lehnt die Vertretung des eigenen Kontos ab", async () => {
    const { kv, store } = fakeKv({ [profilKey("paul")]: LAVINIA_PROFIL });

    expect(await starteVertretung(kv, "paul", "paul", JETZT)).toEqual({ fehler: "selbst" });
    expect(store.has(vertretungKey("paul"))).toBe(false);
  });

  it("lehnt ein unbekanntes Konto ab", async () => {
    const { kv, store } = fakeKv();

    expect(await starteVertretung(kv, "paul", "niemand", JETZT)).toEqual({ fehler: "unbekannt" });
    expect(store.has(vertretungKey("paul"))).toBe(false);
  });

  it("gilt nach Ablauf nicht mehr, auch wenn KV den Eintrag noch liefert", async () => {
    const { kv } = fakeKv({ [profilKey("lavinia")]: LAVINIA_PROFIL });
    await starteVertretung(kv, "paul", "lavinia", JETZT);

    const spaeter = new Date("2026-12-20T13:00:00.000Z");
    expect(await leseVertretung(kv, "paul", spaeter)).toBeNull();
  });

  it("ist ohne Eintrag und bei kaputtem Eintrag keine", async () => {
    expect(await leseVertretung(fakeKv().kv, "paul", JETZT)).toBeNull();
    const kaputt = fakeKv({ [vertretungKey("paul")]: "{nicht json" });
    expect(await leseVertretung(kaputt.kv, "paul", JETZT)).toBeNull();
  });

  it("endet auf Wunsch", async () => {
    const { kv } = fakeKv({ [profilKey("lavinia")]: LAVINIA_PROFIL });
    await starteVertretung(kv, "paul", "lavinia", JETZT);

    await beendeVertretung(kv, "paul");

    expect(await leseVertretung(kv, "paul", JETZT)).toBeNull();
  });
});
