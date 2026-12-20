/**
 * Test-Fixtures: die Schreibwege des alten Steuerungs-Stores (`steuerungsplan`,
 * `steuerung_woche`). Produktiv schreibt sie niemand mehr — seit ADR-0011 schreibt Claude
 * nur Einträge, und der `SteuerungStore` liest nur noch das Markdown, das der Umzug
 * (Spec #94) abholt. Tests brauchen einen Altbestand, den es zu lesen gilt; den legen sie
 * hier an, mit denselben Statements, die der Store früher benutzte.
 */
import { assertValidKw } from "../src/steuerung/steuerungStore.js";

/** Schreibt/überschreibt den alten Steuerungsplan (Upsert auf `user_id`). */
export async function schreibeLegacyPlan(db: D1Database, userId: string, content: string): Promise<void> {
  await db
    .prepare(
      "INSERT INTO steuerungsplan (user_id, content) VALUES (?, ?) " +
        "ON CONFLICT(user_id) DO UPDATE SET content = excluded.content",
    )
    .bind(userId, content)
    .run();
}

/** Schreibt/überschreibt eine alte Woche (Upsert auf `(user_id, kw)`). */
export async function schreibeLegacyWoche(db: D1Database, userId: string, kw: string, content: string): Promise<void> {
  assertValidKw(kw);
  await db
    .prepare(
      "INSERT INTO steuerung_woche (user_id, kw, content) VALUES (?, ?, ?) " +
        "ON CONFLICT(user_id, kw) DO UPDATE SET content = excluded.content",
    )
    .bind(userId, kw, content)
    .run();
}
