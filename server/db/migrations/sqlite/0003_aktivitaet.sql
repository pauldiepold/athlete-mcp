-- Aktivitäten-Archiv (archive-first, src/garmin/docs/adr/0004): ein JSON-Blob pro
-- (user_id, activity_id) mit der schlanken formatAktivitaet-Form — Eckdaten aus der
-- Suche, Session-Werte und Runden aus dem FIT. Original-ZIP, rohes Detail-JSON und
-- Verläufe liegen in R2 (Binding ACTIVITY_BUCKET), nicht hier.
CREATE TABLE IF NOT EXISTS aktivitaet (
  user_id     TEXT    NOT NULL,
  activity_id INTEGER NOT NULL,
  date        TEXT    NOT NULL,
  data        TEXT    NOT NULL,
  PRIMARY KEY (user_id, activity_id)
);

CREATE INDEX IF NOT EXISTS aktivitaet_nach_datum ON aktivitaet (user_id, date);

-- Die abgefragten Tage: an welchen Tagen die Aktivitätssuche vollständig ins Archiv
-- übernommen wurde. Nötig, weil ein Tag ohne Aktivität (der Normalfall) sonst keine
-- Spur hinterließe und jeder Read-Through erneut bei Garmin nachfragte.
CREATE TABLE IF NOT EXISTS aktivitaet_tag (
  user_id    TEXT NOT NULL,
  date       TEXT NOT NULL,
  abgefragt  TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);
