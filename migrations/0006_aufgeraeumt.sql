-- Der Tag des letzten Aufräumens der Grundlagen (Glossar *Aufräumen*): ein Kalendertag
-- `YYYY-MM-DD` an der Konfiguration. Daraus und aus der Länge der Grundlagen rechnet
-- *Zu klären*, wann das nächste Aufräumen fällig ist. Bestandsfassungen behalten `NULL`;
-- welche Art das Feld tragen darf, prüft die Art-Registry (`src/steuerung/arten.ts`,
-- ADR-0015), nicht die Datenbank.
ALTER TABLE steuerung_fassung ADD COLUMN aufgeraeumt TEXT;
