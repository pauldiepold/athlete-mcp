/**
 * Die *Vertretung*: Der Operator arbeitet für eine Weile mit den Daten eines anderen
 * Athleten — in seinem eigenen Claude und in seiner eigenen Weboberfläche. Gedacht für
 * Freunde auf dem kostenlosen Plan, deren Kontingent für einen Umzug nicht reicht, und
 * fürs gemeinsame Planen am Rechner des Operators.
 *
 * Sie liegt **am Konto des Operators** (`user:<id>:vertretung`), nicht im Grant und nicht
 * in der Session: Grant-Props tragen ausschließlich die `userId` (ADR-0007), und ein
 * Umschalter, der an allen Grants und Sessions zugleich wirkt, ist genau das, was der
 * Operator will — auswählen, und Claude liefert die anderen Daten.
 *
 * Der Preis eines solchen Umschalters ist das Vergessen: Wer nicht zurückschaltet, schreibt
 * am nächsten Morgen seine eigene Meldung in ein fremdes Buch. Deshalb endet jede
 * Vertretung nach drei Stunden von selbst. KV verwirft den Eintrag per TTL, und weil das
 * nur ungefähr passiert, prüft das Lesen das Ende zusätzlich selbst.
 *
 * Ob der Aufrufer überhaupt Operator ist, entscheidet nicht dieses Modul, sondern die
 * Stelle, die eine Vertretung startet (der Admin-Guard).
 */

import { getProfil } from "./identitaet.js";

/** Wie lange eine Vertretung gilt, wenn niemand sie vorher beendet. */
export const VERTRETUNG_DAUER_SEKUNDEN = 3 * 60 * 60;

/** Eine laufende Vertretung: wen der Operator vertritt, und bis wann (ISO). */
export interface Vertretung {
  athlet: string;
  bis: string;
}

/** Warum eine Vertretung nicht beginnen konnte. */
export type VertretungsFehler = "selbst" | "unbekannt";

/** KV-Key der Vertretung, am Konto des Operators. */
export function vertretungKey(vertreter: string): string {
  return `user:${vertreter}:vertretung`;
}

/**
 * Startet eine Vertretung und ersetzt eine laufende. Das eigene Konto lässt sich nicht
 * vertreten, ein Konto ohne Profil auch nicht: Es gibt dann niemanden, dessen Namen die
 * Oberfläche und Claude nennen könnten, und meist ist es ein Tippfehler.
 */
export async function starteVertretung(
  kv: KVNamespace,
  vertreter: string,
  athlet: string,
  jetzt: Date = new Date(),
): Promise<Vertretung | { fehler: VertretungsFehler }> {
  if (athlet === vertreter) return { fehler: "selbst" };
  if (!(await getProfil(kv, athlet))) return { fehler: "unbekannt" };

  const vertretung: Vertretung = {
    athlet,
    bis: new Date(jetzt.getTime() + VERTRETUNG_DAUER_SEKUNDEN * 1000).toISOString(),
  };
  await kv.put(vertretungKey(vertreter), JSON.stringify(vertretung), {
    expirationTtl: VERTRETUNG_DAUER_SEKUNDEN,
  });
  return vertretung;
}

/** Die laufende Vertretung des Operators; `null`, wenn keine läuft oder sie abgelaufen ist. */
export async function leseVertretung(
  kv: KVNamespace,
  vertreter: string,
  jetzt: Date = new Date(),
): Promise<Vertretung | null> {
  const roh = await kv.get(vertretungKey(vertreter));
  if (!roh) return null;
  try {
    const vertretung = JSON.parse(roh) as Partial<Vertretung>;
    if (typeof vertretung.athlet !== "string" || typeof vertretung.bis !== "string") return null;
    if (!(Date.parse(vertretung.bis) > jetzt.getTime())) return null;
    return { athlet: vertretung.athlet, bis: vertretung.bis };
  } catch {
    return null;
  }
}

/** Beendet die Vertretung des Operators; ohne laufende ändert das nichts. */
export async function beendeVertretung(kv: KVNamespace, vertreter: string): Promise<void> {
  await kv.delete(vertretungKey(vertreter));
}
