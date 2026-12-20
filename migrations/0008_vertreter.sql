-- Wer eine Fassung in *Vertretung* geschrieben hat (Glossar *Vertretung*): die `userId` des
-- Operators, der in seinem Claude für diesen Athleten gearbeitet hat. `NULL` heißt, der
-- Athlet hat selbst geschrieben, und das gilt für alle Bestandsfassungen. Nicht dasselbe
-- wie `urheber`: Der sagt, wer entschieden hat, dieses Feld, wer am Chat saß.
ALTER TABLE steuerung_fassung ADD COLUMN vertreter TEXT;
