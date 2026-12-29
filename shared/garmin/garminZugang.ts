/**
 * Der Zugang zur **Garmin Personal API** (ADR-0004): der Personal API Key des
 * Athleten, das daraus getauschte kurzlebige Token und der Weg dazwischen.
 *
 * Löst den SSO-Widget-Flow samt DI-Bündel und MFA-Zwischenzustand ab. Was bleibt, ist
 * deutlich schlichter: Der Athlet legt sich in Garmin Connect selbst einen Key an und
 * trägt ihn unter `/einstellungen` ein. Gegen diesen Key tauschen wir bei Bedarf ein
 * JWT mit 24 h Laufzeit; einen Refresh-Token gibt es nicht, der Key **ist** die
 * Dauer-Berechtigung.
 *
 * Im KV liegt alles in einem Eintrag, `user:<id>:garmin` = `{ key, ablauf, token,
 * token_ablauf }`. Ein Eintrag ohne `key` ist ein DI-Bündel aus der Zeit vor dem
 * Umstieg — harter Schnitt, es wird nicht migriert und gilt als „nicht verbunden".
 *
 * Zwei Feststellungen aus der Live-Stichprobe tragen das Design:
 * - **Ein zweiter Token entwertet den ersten nicht.** Zwei gleichzeitige Requests, die
 *   beide tauschen, schaden sich also nicht, und Staging und prod können denselben Key
 *   benutzen. Deshalb gibt es keine Sperre um den Tausch.
 * - **Das Ablaufdatum des Keys liefert die API nicht.** Es kommt aus der Laufzeit,
 *   die der Athlet beim Hinterlegen auswählt (`keyAblauf`).
 */

import { istAbgelaufen } from "./keyAblauf";

export const PERSONAL_API_BASIS = "https://personal.connectapi.garmin.com";

const TOKEN_PFAD =
  "/personalapitoken-service/personal-api/personal-api-key/token";

/**
 * Erneuert wird, sobald weniger als eine Stunde übrig ist — nicht erst kurz vor
 * Schluss. Ein Hol-Lauf über mehrere Stücke soll nicht mittendrin in ein 401 laufen,
 * und eine Stunde Vorlauf kostet bei 24 h Laufzeit höchstens einen Tausch mehr am Tag.
 */
export const TOKEN_ERNEUERN_VOR_MS = 60 * 60 * 1000;

/** Der Eintrag `user:<id>:garmin`. */
export interface GarminZugang {
  /** Der Personal API Key, so wie der Athlet ihn eingefügt hat. */
  key: string;
  /** Wann der Key abläuft (ISO) — von uns aus der gewählten Laufzeit gerechnet. */
  ablauf: string;
  /** Das zuletzt getauschte Token; `null`, solange noch keins getauscht wurde. */
  token: string | null;
  /** Wann dieses Token abläuft (ISO, aus dem `exp`-Claim). */
  token_ablauf: string | null;
}

/**
 * Garmin hat den Key abgelehnt (401/403 beim Token-Tausch): abgelaufen, widerrufen
 * oder falsch kopiert. Ein eigener Typ, weil der Fehler-Marker dafür einen anderen
 * Satz trägt als für eine Störung bei Garmin — „leg einen neuen Key an" ist eine
 * andere Aufgabe als „warte bis morgen".
 */
export class GarminKeyUngueltig extends Error {
  constructor(status: number) {
    super(`Garmin hat den Personal API Key abgelehnt (HTTP ${status})`);
    this.name = "GarminKeyUngueltig";
  }
}

/**
 * Der Satz für den Fehler-Marker, wenn Garmin den Key **abgelehnt** hat (ADR-0004).
 * Eigener Satz neben `FEHLER_MELDUNG.garmin`, weil die Aufgabe eine andere ist: Hier
 * hilft kein Abwarten, nur ein neuer Key.
 *
 * Steht neben `GarminKeyUngueltig` und nicht in `verbindungen` (Issue #79): Der Satz
 * ist Garmin-Wissen. `garmin/` nimmt aus `verbindungen` nur das Allgemeine — Marker
 * setzen und löschen, die Meldung für eine gewöhnliche Störung —, während
 * `verbindungen` den Garmin-Zugang selbst liest. Ein Garmin-Satz in `verbindungen`,
 * den `garmin/` sich wieder abholt, wäre die verkehrte Richtung.
 */
export const GARMIN_KEY_ABGELEHNT =
  "Garmin hat deinen Personal API Key abgelehnt — vermutlich ist er abgelaufen oder " +
  "wurde gelöscht. Bitte lege in Garmin Connect einen neuen an und hinterlege ihn hier.";

/**
 * Es gibt gar keinen gültigen Zugang: nie hinterlegt, ein DI-Bündel von vor dem
 * Umstieg, oder der Key ist laut unserem Datum abgelaufen. Kein Aufruf ging raus —
 * deshalb setzt dieser Fall **keinen** Fehler-Marker: Die Oberfläche leitet „fehlt"
 * bzw. „abgelaufen" selbst aus dem KV ab.
 */
export class GarminKeyFehlt extends Error {
  constructor(userId: string) {
    super(`Kein gültiger Garmin Personal API Key für ${userId}`);
    this.name = "GarminKeyFehlt";
  }
}

export function garminKey(userId: string): string {
  return `user:${userId}:garmin`;
}

/**
 * Der Eintrag `user:<id>:garmin`, gedeutet: der Zugang, falls er trägt, und ob dort
 * stattdessen noch ein **Login von vor dem Umstieg** liegt (Issue #82).
 *
 * Beides gilt als „nicht verbunden" (`zugang: null`). Unterschieden wird trotzdem,
 * weil die Bestandsathleten eine andere Erklärung brauchen als jemand, der Garmin nie
 * verbunden hat: Ihnen hat niemand gesagt, dass ihr Login nicht mehr gilt — es gibt
 * keine Rundmail, das Verfahren und die Einstellungen sagen es ihnen.
 *
 * Erkannt wird das alte DI-Bündel an seinem `di_token`; ein Eintrag mit Key, aber
 * ohne lesbares Datum, ist kein alter Login, sondern einfach keiner (siehe
 * `leseGarminZugang`).
 */
export interface GarminEintrag {
  zugang: GarminZugang | null;
  vorUmstieg: boolean;
}

/** Rein: den rohen KV-Wert deuten. Unlesbares gilt als kein Eintrag. */
export function deuteGarminEintrag(roh: string | null): GarminEintrag {
  const keiner: GarminEintrag = { zugang: null, vorUmstieg: false };
  if (!roh) return keiner;
  let eintrag: Partial<GarminZugang> & { di_token?: unknown };
  try {
    eintrag = JSON.parse(roh);
  } catch {
    return keiner;
  }
  if (!eintrag || typeof eintrag !== "object") return keiner;
  if (typeof eintrag.key !== "string" || !eintrag.key) {
    return { zugang: null, vorUmstieg: typeof eintrag.di_token === "string" };
  }
  if (typeof eintrag.ablauf !== "string" || Number.isNaN(Date.parse(eintrag.ablauf))) {
    return keiner;
  }
  return {
    zugang: {
      key: eintrag.key,
      ablauf: eintrag.ablauf,
      token: eintrag.token ?? null,
      token_ablauf: eintrag.token_ablauf ?? null,
    },
    vorUmstieg: false,
  };
}

/** Der gedeutete Eintrag aus dem KV — ein `get`. */
export async function leseGarminEintrag(
  kv: KVNamespace,
  userId: string,
): Promise<GarminEintrag> {
  return deuteGarminEintrag(await kv.get(garminKey(userId)));
}

/**
 * Der Zugang aus dem KV — oder `null`, wenn keiner da ist **oder** der Eintrag noch
 * die Form von vor dem Umstieg hat. Unlesbares gilt als keiner.
 *
 * Dazu zählt ein Key **ohne lesbares `ablauf`** (Issue #79). Als Zugang mit leerem
 * Datum hielte ihn `istVerbunden` für verbunden, `verbindungsZustand` sähe kein
 * Ablaufdatum und damit nichts Kaputtes, die Token-Quelle aber einen abgelaufenen Key
 * — die Oberfläche zeigte „verbunden", während die Tools „kein Key" sagen. Unser
 * eigenes Hinterlegen schreibt das Datum immer; fehlt es, ist der Eintrag nicht von
 * uns, und neu hinterlegen ist die einzige Reparatur.
 */
export async function leseGarminZugang(
  kv: KVNamespace,
  userId: string,
): Promise<GarminZugang | null> {
  return (await leseGarminEintrag(kv, userId)).zugang;
}

/**
 * Schreibt den Zugang — jedes Feld einzeln statt eines durchgereichten Objekts, damit
 * nie etwas anderes mit in den KV wandert als diese vier Felder.
 */
export async function schreibeGarminZugang(
  kv: KVNamespace,
  userId: string,
  zugang: GarminZugang,
): Promise<void> {
  await kv.put(
    garminKey(userId),
    JSON.stringify({
      key: zugang.key,
      ablauf: zugang.ablauf,
      token: zugang.token,
      token_ablauf: zugang.token_ablauf,
    }),
  );
}

/** Hat der Athlet einen Key hinterlegt, der laut unserem Datum noch gilt? */
export function istGueltig(
  zugang: GarminZugang | null,
  jetzt: Date = new Date(),
): boolean {
  return zugang !== null && !istAbgelaufen(zugang.ablauf, jetzt);
}

/** Der `exp`-Claim eines JWT als ISO-Zeitstempel; `null`, wenn keiner lesbar ist. */
export function jwtAblauf(jwt: string): string | null {
  const payload = jwt.split(".")[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(base64)) as { exp?: unknown };
    return typeof claims.exp === "number"
      ? new Date(claims.exp * 1000).toISOString()
      : null;
  } catch {
    return null;
  }
}

export interface GetauschtesToken {
  token: string;
  token_ablauf: string;
}

/**
 * Tauscht den Key gegen ein Token. Auch der Prüfstein beim Hinterlegen: Ein Key, den
 * Garmin hier nicht annimmt, wird gar nicht erst gespeichert.
 *
 * Die Antwort ist das JWT **im Klartext**, kein JSON. Anführungszeichen drumherum
 * werden trotzdem toleriert — sollte Garmin die Antwort eines Tages als JSON-String
 * ausliefern, soll das nicht wie ein abgelehnter Key aussehen.
 */
export async function tauscheToken(
  key: string,
  basis: string = PERSONAL_API_BASIS,
): Promise<GetauschtesToken> {
  const res = await fetch(`${basis}${TOKEN_PFAD}`, {
    method: "POST",
    headers: { Authorization: `ApiKey ${key}` },
  });

  if (res.status === 401 || res.status === 403) {
    throw new GarminKeyUngueltig(res.status);
  }
  if (!res.ok) {
    throw new Error(`Garmin-Token-Tausch HTTP ${res.status}`);
  }

  const token = (await res.text()).trim().replace(/^"|"$/g, "");
  const token_ablauf = jwtAblauf(token);
  if (!token_ablauf) {
    throw new Error("Garmin-Token-Tausch ohne lesbares JWT");
  }
  return { token, token_ablauf };
}

/** Was der Client braucht: ein gültiges Token, auf Wunsch frisch getauscht. */
export interface TokenQuelle {
  token(optionen?: { erzwingen?: boolean }): Promise<string>;
}

/**
 * Die Token-Quelle eines Athleten über dem KV: liefert das gespeicherte Token,
 * solange es noch mindestens eine Stunde gilt, und tauscht sonst neu — erst bei
 * Bedarf, nicht auf Vorrat.
 *
 * Das Ablegen des frischen Tokens ist best-effort: Scheitert es, wird das Token
 * trotzdem benutzt (Issue #81).
 *
 * `erzwingen` ist der Weg für ein 401 mitten im Abruf: Garmin kann ein Token früher
 * verwerfen, als `exp` behauptet. Dann einmal neu tauschen; scheitert schon das,
 * wirft der Tausch `GarminKeyUngueltig`.
 */
export class GarminTokenQuelle implements TokenQuelle {
  constructor(
    private readonly kv: KVNamespace,
    private readonly userId: string,
    private readonly tausche: (key: string) => Promise<GetauschtesToken> = tauscheToken,
    private readonly jetzt: () => Date = () => new Date(),
    private readonly logFehler: (nachricht: string) => void = console.error,
  ) {}

  async token({ erzwingen = false }: { erzwingen?: boolean } = {}): Promise<string> {
    const zugang = await leseGarminZugang(this.kv, this.userId);
    if (!zugang || !istGueltig(zugang, this.jetzt())) {
      throw new GarminKeyFehlt(this.userId);
    }

    if (!erzwingen && zugang.token && zugang.token_ablauf) {
      const rest = Date.parse(zugang.token_ablauf) - this.jetzt().getTime();
      if (rest > TOKEN_ERNEUERN_VOR_MS) return zugang.token;
    }

    const neu = await this.tausche(zugang.key);
    // Best-effort (Issue #81): Parallele Tool-Aufrufe tauschen gern gleichzeitig und
    // schreiben denselben Schlüssel, worauf KV mit 429 antworten kann. Das Token ist
    // trotzdem gültig — scheitert nur das Ablegen, tauscht der nächste Aufruf eben neu.
    try {
      await schreibeGarminZugang(this.kv, this.userId, { ...zugang, ...neu });
    } catch (err) {
      this.logFehler(`Garmin-Token für ${this.userId} nicht abgelegt: ${(err as Error).message}`);
    }
    return neu.token;
  }
}
