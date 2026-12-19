-- Rennen mit festen Feldern (Issue #112): Distanz, Zielzeit und Ergebnis stehen nicht
-- mehr nur im Text. Bestandsfassungen behalten `NULL`; Pflicht ist `distanz_km` nur für
-- neue Fassungen eines Rennens, und das prüft die Art-Registry (`src/steuerung/arten.ts`,
-- ADR-0015), nicht die Datenbank. `zielzeit` und `ergebnis` sind Text in der Form
-- `H:MM:SS` oder `M:SS`.
ALTER TABLE steuerung_fassung ADD COLUMN distanz_km REAL;
ALTER TABLE steuerung_fassung ADD COLUMN zielzeit TEXT;
ALTER TABLE steuerung_fassung ADD COLUMN ergebnis TEXT;
