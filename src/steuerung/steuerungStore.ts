/**
 * Tiefes Modul: D1-gestützter Store für das **Legacy-Markdown** des Steuerungs-Kontexts —
 * die Grundlagen („Steuerungsplan“) und die Wochen im alten Format, je rohes Markdown per
 * user_id. Das war das erste eigene Write-Modell des Workers (ADR-0002); seit ADR-0010
 * liegt das Trainingsbuch in Einträgen mit Fassungen (`TrainingsbuchStore`), und seit #97
 * schreibt kein Tool mehr hierher. Der Store ist heute ein **Lesestore** für den Altbestand
 * (Umzug, ADR-0014, und alte Wochen). Die Schreibwege gibt es nur noch als Test-Fixture
 * (`test/legacyStore.ts`).
 *
 * get-Methoden liefern bei Nichtexistenz leer ("" bzw. []), damit der Agent den
 * "noch nichts da → anlegen"-Fall ohne Error-Handling erkennt. `kw` wird streng
 * validiert (`istKalenderwoche`: Form und Existenz), weil der Wert als Primary-Key in die Sortierung von
 * listWochen eingeht — ein abweichendes Format verteilte Wochen still inkonsistent.
 *
 * Schema: migrations/0002_steuerung.sql. Siehe ADR-0002 (steuerung-eigenes-write-modell-in-d1).
 */

import { istKalenderwoche } from "../garmin/isoWoche.js";

/** True, wenn `kw` eine Kalenderwoche im sortierbaren ISO-Format YYYY-Www ist, die es gibt. */
export function isValidKw(kw: string): boolean {
  return istKalenderwoche(kw);
}

/** Wirft bei abweichendem `kw`-Format (Invariante der listWochen-Sortierung). */
export function assertValidKw(kw: string): void {
  if (!isValidKw(kw)) {
    throw new Error(
      `Ungültige kw "${kw}": erwartet ISO-Format YYYY-Www (z. B. 2026-W25).`,
    );
  }
}

export class SteuerungStore {
  constructor(private readonly db: D1Database) {}

  /** Der Steuerungsplan des Nutzers ("" wenn noch keiner gesetzt). */
  async getPlan(userId: string): Promise<string> {
    const row = await this.db
      .prepare("SELECT content FROM steuerungsplan WHERE user_id = ?")
      .bind(userId)
      .first<{ content: string }>();
    return row?.content ?? "";
  }

  /** Vorhandene Wochen-Keys des Nutzers, aufsteigend ([] wenn keine). */
  async listWochen(userId: string): Promise<string[]> {
    const { results } = await this.db
      .prepare(
        "SELECT kw FROM steuerung_woche WHERE user_id = ? ORDER BY kw",
      )
      .bind(userId)
      .all<{ kw: string }>();
    return results.map((r) => r.kw);
  }

  /** Eine Woche ("" wenn die kw noch nicht existiert). */
  async getWoche(userId: string, kw: string): Promise<string> {
    assertValidKw(kw);
    const row = await this.db
      .prepare("SELECT content FROM steuerung_woche WHERE user_id = ? AND kw = ?")
      .bind(userId, kw)
      .first<{ content: string }>();
    return row?.content ?? "";
  }
}
