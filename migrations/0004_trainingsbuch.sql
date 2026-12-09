-- Trainingsbuch aus Einträgen mit Fassungen (ADR-0010, Spec #94). Vollständig für die
-- ganze Spec in einer Migration, damit die Folgetickets keine eigene brauchen. Die
-- Tabellen `steuerungsplan` und `steuerung_woche` bleiben unverändert stehen: Sie sind
-- der Legacy-Bestand (ADR-0014). Was für welche Art gilt, steht nicht hier, sondern in
-- der Art-Registry `src/steuerung/arten.ts` (ADR-0015).

-- Ein Eintrag: feste ID, unveränderliche Art, genau ein Athlet. Die ID ist kurz (`e57`)
-- und je Athlet fortlaufend (`nr`); jeder Zugriff geht über (user_id, id), eine fremde ID
-- findet deshalb nichts und verhält sich wie eine unbekannte.
CREATE TABLE IF NOT EXISTS steuerung_eintrag (
  user_id TEXT    NOT NULL,
  id      TEXT    NOT NULL,
  nr      INTEGER NOT NULL,
  art     TEXT    NOT NULL,
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, nr)
);

-- Eine Fassung trägt den **vollständigen** Stand des Eintrags, nicht nur die Änderung:
-- Gültig ist die neueste (höchste `nr`), ältere werden nie überschrieben. `warum` ist ab
-- der zweiten Fassung Pflicht (geprüft in der Registry, nicht hier).
-- `datum` ist TEXT in ISO, bei Meldungen mit Uhrzeit. `block` und `zielrennen` sind
-- Verweis-IDs auf Einträge desselben Athleten. `schluessel` und `sperre` sind 0/1.
CREATE TABLE IF NOT EXISTS steuerung_fassung (
  user_id       TEXT    NOT NULL,
  eintrag_id    TEXT    NOT NULL,
  nr            INTEGER NOT NULL,
  zeitpunkt     TEXT    NOT NULL,
  warum         TEXT,
  titel         TEXT    NOT NULL,
  text          TEXT,
  status        TEXT    NOT NULL,
  urheber       TEXT    NOT NULL,
  woche         TEXT,
  datum         TEXT,
  aktivitaet_id INTEGER,
  block         TEXT,
  von_kw        TEXT,
  bis_kw        TEXT,
  zielrennen    TEXT,
  schluessel    INTEGER NOT NULL DEFAULT 0,
  sperre        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, eintrag_id, nr),
  FOREIGN KEY (user_id, eintrag_id) REFERENCES steuerung_eintrag (user_id, id)
);

-- Das Merkmal „Umzug abgeschlossen“ je Athlet (ADR-0014): gesetzt, wenn Claude den Umzug
-- der Legacy-Grundlagen ausdrücklich abschließt. Fehlt die Zeile, ist er es nicht.
CREATE TABLE IF NOT EXISTS steuerung_umzug (
  user_id       TEXT PRIMARY KEY,
  abgeschlossen TEXT NOT NULL
);
