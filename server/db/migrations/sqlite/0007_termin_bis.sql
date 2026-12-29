-- Der letzte Tag eines Termins (Glossar *Termin*): ein Kalendertag `YYYY-MM-DD`, fehlt er,
-- ist der Termin nur `datum`. Bestandsfassungen behalten `NULL`; welche Art das Feld
-- tragen darf, prüft die Art-Registry (`src/steuerung/arten.ts`, ADR-0015), nicht die
-- Datenbank.
ALTER TABLE steuerung_fassung ADD COLUMN bis TEXT;
