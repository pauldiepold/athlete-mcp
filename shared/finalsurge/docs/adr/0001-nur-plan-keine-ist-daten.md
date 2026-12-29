# Nur die Plan-Seite liefern, Ist-Daten verwerfen

Final Surges `WorkoutList` liefert pro Eintrag sowohl die geplante Coach-Vorgabe als auch die absolvierten Mess-Daten (`Activities[].Laps`, HR, Pace, Power, GPS, Wetter, Sync-Felder). Dieser Server gibt bewusst **nur die Plan-Seite** zurück (`name`, `description`, `activity_type_name`, `activity_sub_type_name`, `is_race`) und strippt alle Ist-Daten weg.

**Warum:** Die absolvierten Läufe besitzt der Strava-Connector. Würde dieser Server Plan und Ist mischen, gäbe es zwei Quellen für dasselbe „Ist" und Claude müsste sie deduplizieren. Die scharfe Trennung — Final Surge = Plan, Strava = Ist — hält die Verantwortung jedes Connectors eindeutig.

**Konsequenz / nicht-offensichtlich:** Ein künftiger Leser sieht in der API-Antwort reiche Ist-Daten und könnte versucht sein, sie „auch noch" durchzureichen. Das ist eine absichtliche Auslassung, kein Versehen. Strukturierte *Plan*-Felder (`planned_*`) existieren ohnehin nicht befüllt (siehe Issue #1); die Vorgabe steckt vollständig im Freitext aus `name` + `description`.

## Nachtrag (Issue #77): Das Ist kommt von Garmin

Seit [shared/garmin/ADR-0004](../../../garmin/docs/adr/0004-garmin-personal-api-aktivitaeten-statt-strava.md) besitzt nicht mehr der Strava-Connector die absolvierten Läufe, sondern der Garmin-Kontext dieses Servers (`get_activities` mit Runden aus dem FIT-Original). Die Entscheidung hier bleibt und wird dadurch eher schärfer: Final Surge = Plan, Garmin = Ist. Final Surges Ist-Daten weiter zu verwerfen heißt, dass es für das Ist genau eine Quelle gibt — genau das, was dieses ADR wollte. Claudes eigener Strava-Connector bleibt optional für Beschreibungen, ist aber keine Ist-Quelle mehr.

## Nachtrag (Issue #110): Aus der Uhr übernommene Läufe sind kein Coach-Plan

Final Surge übernimmt die gelaufenen Einheiten aus Garmin in die `WorkoutList`. Steht dem Lauf keine Coach-Vorgabe gegenüber, kommt er als eigener Eintrag des Athleten durch: ohne Name, ohne Beschreibung. Bis #110 machte `get_week` daraus „Coach-Plan: Workout (Laufen)“ samt „Soll: der Coach-Plan“, und Claude bewertete gegen einen Plan, den es nie gab.

**Entscheidung:** Ein Eintrag mit `external_data_source` (z. B. `Garmin Connect Sync: … -- Garmin Forerunner 970`) und ohne `coach_assigned` ist ein übernommenes Ist und fällt aus dem Coach-Plan, in `get_week` wie in `get_planned_workouts` und dem damaligen `get_upcoming_workouts` (seit dem Prompt-Audit entfallen, `get_planned_workouts` deckt es ab; `istUebernommenesIst`, `coachPlanAus` in `formatWorkout.ts`). Damit fehlt auch das „Soll: der Coach-Plan“ an solchen Tagen.

**Warum diese Felder und nicht „kein Name, keine Beschreibung“:** Die Rohdaten (`archive/workoutlist-5w.json`, 50 Einträge, fünf Wochen) zeigen drei Sorten:

| Sorte | `user_key` | `coach_assigned` | `external_data_source` | Name/Beschreibung |
|---|---|---|---|---|
| Plan des Teams, noch nicht gelaufen; auch Ruhetage und Termine | Team | `false` | leer | wie vom Coach, Ruhetag ohne Namen |
| Coach-Einheit, mit dem Lauf zusammengeführt | Athlet | `true` (`coach_user_key` = Team) | gesetzt | wie vom Coach |
| Übernommener Lauf ohne Vorgabe | Athlet | `false` | gesetzt | leer |

Nur die dritte Sorte ist kein Plan, und genau sie hat als einzige `external_data_source` ohne `coach_assigned` (in den Daten deckungsgleich mit `valid_merge_source: true`). „Kein Name“ allein hätte die Ruhetage des Teams mitgenommen, die ebenfalls ohne Namen kommen. Ruhetage und Termine haben nie eine `external_data_source` und bleiben.

**Plan und Lauf am selben Tag:** Führt Final Surge Plan und Lauf zusammen, bleibt **ein** Eintrag, `coach_assigned` mit Name und Beschreibung der Vorgabe: Er bleibt im Coach-Plan. Passt der Lauf nicht zur Vorgabe (z. B. Rad am Tag eines geplanten Longruns), bleiben **zwei**: der Plan des Teams und der übernommene Lauf. Der Plan bleibt, nur der Lauf fällt weg.

**Einträge anderer Athleten:** Nicht mitgenommen. Abgefragt wird mit `scope=USER` und dem eigenen `user_key`; in den Rohdaten stehen nur Einträge des Teams und des Athleten selbst, kein einziger eines anderen Athleten. Einen Filter über `user_key` ließe sich an diesen Daten nicht prüfen, und den Schlüssel des Teams kennt der Server nicht im Voraus. Der Warnsatz im Trainingsverfahren bleibt deshalb.
