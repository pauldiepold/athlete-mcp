/**
 * Tiefes Modul: das Archiv der **Aktivitäten** — D1 für die schlanke Form, aus der
 * die Tools lesen, R2 für die großen, selten gelesenen Teile (ADR-0004). Pendant zu
 * `KoerperdatenArchive`; implementiert `AktivitaetStore`.
 *
 * D1 (`migrations/0003_aktivitaet.sql`): `aktivitaet` mit einem JSON-Blob je
 * (user_id, activity_id), daneben `aktivitaet_tag` mit den abgefragten Tagen.
 *
 * R2, je Aktivität unter `<userId>/<activityId>/`:
 * - `original.zip` — das FIT-ZIP, wie Garmin es geliefert hat,
 * - `detail.json` — das rohe Detail-JSON,
 * - `verlaeufe.json` — die Verläufe in voller Auflösung, spaltenweise.
 *
 * Geschrieben wird **R2 zuerst, D1 zuletzt**: Die Zeile in D1 ist das, woran der Import
 * „schon da" erkennt. Bricht ein Import zwischen beiden ab, fehlt die Zeile, und der
 * nächste Lauf schreibt alles neu — umgekehrt stünde eine Zeile ohne Verläufe da.
 *
 * Integrationsebene — kein Unit-Test, wie beim Körperdaten-Archiv.
 */

import type { AktivitaetBlobs, AktivitaetStore } from "./aktivitaetImport.js";
import type { Verlaeufe } from "./fitAktivitaet.js";
import type { Aktivitaet } from "./formatAktivitaet.js";

/**
 * D1 begrenzt die gebundenen Parameter je Statement auf 100. Die Abfrage nach
 * vorhandenen Ids bindet `userId` plus die Ids — in Stücken darunter.
 */
const IDS_JE_ABFRAGE = 90;

/**
 * Die Tage, an denen ein Athlet Aktivitäten im Archiv hat, aufsteigend, jeder einmal.
 * Ohne Bucket, weil nur D1 gefragt wird: Die Wochenliste des Trainingsbuchs braucht nur
 * die Daten (Issue #110).
 */
export async function tageMitAktivitaet(db: D1Database, userId: string): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT DISTINCT date FROM aktivitaet WHERE user_id = ? ORDER BY date")
    .bind(userId)
    .all<{ date: string }>();
  return results.map((r) => r.date);
}

export class AktivitaetArchive implements AktivitaetStore {
  constructor(
    private readonly db: D1Database,
    private readonly bucket: R2Bucket,
  ) {}

  private pfad(userId: string, id: number, datei: string): string {
    return `${userId}/${id}/${datei}`;
  }

  async readRange(userId: string, start: string, end: string): Promise<Aktivitaet[]> {
    const { results } = await this.db
      .prepare(
        "SELECT data FROM aktivitaet WHERE user_id = ? AND date BETWEEN ? AND ? " +
          "ORDER BY json_extract(data, '$.start_local'), activity_id",
      )
      .bind(userId, start, end)
      .all<{ data: string }>();
    return results.map((r) => JSON.parse(r.data) as Aktivitaet);
  }

  async read(userId: string, id: number): Promise<Aktivitaet | null> {
    const row = await this.db
      .prepare("SELECT data FROM aktivitaet WHERE user_id = ? AND activity_id = ?")
      .bind(userId, id)
      .first<{ data: string }>();
    return row ? (JSON.parse(row.data) as Aktivitaet) : null;
  }

  async vorhandeneIds(userId: string, ids: number[]): Promise<Set<number>> {
    const vorhanden = new Set<number>();
    for (let i = 0; i < ids.length; i += IDS_JE_ABFRAGE) {
      const stueck = ids.slice(i, i + IDS_JE_ABFRAGE);
      const { results } = await this.db
        .prepare(
          `SELECT activity_id FROM aktivitaet WHERE user_id = ? AND activity_id IN (${stueck.map(() => "?").join(", ")})`,
        )
        .bind(userId, ...stueck)
        .all<{ activity_id: number }>();
      for (const r of results) vorhanden.add(Number(r.activity_id));
    }
    return vorhanden;
  }

  async abgefragteTage(userId: string, start: string, end: string): Promise<Set<string>> {
    const { results } = await this.db
      .prepare("SELECT date FROM aktivitaet_tag WHERE user_id = ? AND date BETWEEN ? AND ?")
      .bind(userId, start, end)
      .all<{ date: string }>();
    return new Set(results.map((r) => r.date));
  }

  async schreibe(userId: string, aktivitaet: Aktivitaet, blobs: AktivitaetBlobs): Promise<void> {
    const id = aktivitaet.id;
    if (blobs.original) {
      await this.bucket.put(this.pfad(userId, id, "original.zip"), blobs.original, {
        httpMetadata: { contentType: "application/zip" },
      });
    }
    await this.bucket.put(this.pfad(userId, id, "detail.json"), blobs.detail, {
      httpMetadata: { contentType: "application/json" },
    });
    if (blobs.verlaeufe) {
      await this.bucket.put(this.pfad(userId, id, "verlaeufe.json"), JSON.stringify(blobs.verlaeufe), {
        httpMetadata: { contentType: "application/json" },
      });
    }

    await this.db
      .prepare(
        "INSERT INTO aktivitaet (user_id, activity_id, date, data) VALUES (?, ?, ?, ?) " +
          "ON CONFLICT(user_id, activity_id) DO UPDATE SET date = excluded.date, data = excluded.data",
      )
      .bind(userId, id, aktivitaet.date, JSON.stringify(aktivitaet))
      .run();
  }

  async markiereTage(userId: string, tage: string[]): Promise<void> {
    if (tage.length === 0) return;
    const jetzt = new Date().toISOString();
    const stmt = this.db.prepare(
      "INSERT INTO aktivitaet_tag (user_id, date, abgefragt) VALUES (?, ?, ?) " +
        "ON CONFLICT(user_id, date) DO UPDATE SET abgefragt = excluded.abgefragt",
    );
    await this.db.batch(tage.map((t) => stmt.bind(userId, t, jetzt)));
  }

  async leseVerlaeufe(userId: string, id: number): Promise<Verlaeufe | null> {
    const objekt = await this.bucket.get(this.pfad(userId, id, "verlaeufe.json"));
    return objekt ? ((await objekt.json()) as Verlaeufe) : null;
  }
}
