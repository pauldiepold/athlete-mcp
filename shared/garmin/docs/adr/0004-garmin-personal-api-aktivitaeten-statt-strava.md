# Garmin Personal API statt inoffiziellem SSO; Aktivitäten von Garmin statt Strava

Garmin hat am 21.10.2026 mit der Stufe **Personal** einen offiziellen, kostenlosen, rein lesenden Zugang gestartet: Jeder Athlet legt sich in Garmin Connect selbst einen **Personal API Key** an. Wir steigen **in einem harten Schnitt** darauf um. SSO-Widget-Flow, MFA-Zwischenzustand und DI-Bündel fallen weg. Weil die neue API auch **Aktivitäten** liefert, kommt der absolvierte Lauf künftig von Garmin. Strava binden wir nicht an. Die inhaltlichen Entscheidungen stehen im PRD #74, die technischen kommen aus der Runde in #72.

Ersetzt den Zugangsteil von [ADR-0001](./0001-koerperdaten-live-api-archive-first.md) (inoffizielle API, externes Token-Seeding). Die Architektur bleibt: **archive-first**, D1 als Archiv, heute und gestern live, Lücken per Read-Through, nächtlicher Cron mit [Nachlauffenster](./0003-koerperdaten-cron-nachlauffenster.md).

## Live-Stichprobe (29.11.2026, Pauls Konto)

Gegen Swagger-Spec und offiziellen Python-Client verifiziert. Die Antworten liegen gitignored unter `shared/garmin/__fixtures__/personal/`.

- **Token:** `POST …/personal-api-key/token` mit `Authorization: ApiKey <key>` liefert ein JWT mit 24 h Laufzeit (`exp`-Claim). Einen Refresh-Token gibt es nicht. **Ein zweiter Token entwertet den ersten nicht.** Damit können dev und prod denselben Key nutzen. Das Ablaufdatum des **Keys** liefert die API nicht.
- **Zeitfenster:** `v2/dailysummaries` über 365 Tage und HRV-Range über 365 Tage funktionieren in je einer Abfrage. Schlaf-Summaries gehen bis maximal 31 Tage. Bei der Aktivitätssuche ergibt `limit=1000` eine 500, also paginieren wir mit ≤ 100.
- **Rate-Limits** sind weder dokumentiert noch gesendet. Wir laufen weiter sequentiell und defensiv.
- **Readiness, Training Status, akute Last:** nicht enthalten.
- **Hauttemperatur:** nicht enthalten, auch nicht im Schlaf-Endpunkt.
- **VO2max:** enthalten (`metrics-service/metrics/maxmet/daily`, 365 Tage in einer Abfrage).
- **Aktivitäten:**
  - Die Suche liefert Eckdaten, `lapCount` und `hrTimeInZone_1..5`.
  - Das Detail-JSON enthält **keine Runden**: `splitSummaries` sind nach Typ aggregiert (z. B. `INTERVAL_ACTIVE: 4`). Verläufe enthält es auch nicht.
  - Das **FIT-Original** (`download-service`, ZIP) enthält beides: 21 Runden der Einheit vom 28.11. (5×3 km), deckungsgleich mit Strava in Distanz, Ø/Max-HF und Kadenz. Dazu kommen 1-Hz-Records mit HF, Pace, Höhe, Kadenz, Leistung und Laufdynamik. Abgeleitete Werte sind **nicht** entfernt: Training Effect, Time in Zone, RPE und Feel sind vorhanden.

## Entscheidungen

**Zugang**
- Den Key trägt der Athlet unter `/einstellungen` ein. Dort steht auch eine Anleitung, wie man ihn in Garmin Connect anlegt. Die Laufzeit (30/90/180/365 Tage) wählt er dabei aus, daraus rechnen wir das Ablaufdatum. Garmin verrät es uns nicht.
- `user:<id>:garmin` enthält neu `{ key, ablauf, token, token_ablauf }`. Der Token wird erst bei Bedarf getauscht und erneuert, sobald weniger als eine Stunde Laufzeit übrig ist. Bei einem 401 wird er einmal erzwungen neu getauscht, scheitert das, gilt der Key als ungültig (Fehler-Marker).
- **Ablauf-Hinweis** ab 14 Tagen vor Ablauf (im Code nur über `ABLAUF_HINWEIS_TAGE`): auf der Startseite und als Zeile in den Antworten der Garmin-Tools, damit Claude es anspricht. Garmin mailt zusätzlich etwa eine Woche vorher.
- **Harter Schnitt:** Bestehende Verbindungen werden nicht migriert. Ohne gültigen Key antworten die Garmin-Tools mit einer Erklärung und dem Link zu `/einstellungen`. Das Archiv bleibt unangetastet. `garmin:mfa:*`, das DI-Bündel und `garminSso*`, `garminAuth` und `garminMfaSpeicher` werden entfernt.

**Körperdaten**
- Der Hol-Lauf fragt **Zeiträume** über die Range-Endpunkte ab (Dailies, Schlaf in 31-Tage-Stücken, HRV, Body Battery, Stress, VO2max), nicht mehr fünf Endpunkte pro Tag.
- Readiness, akute Last und Hauttemperatur fallen aus der Form. **VO2max** kommt neu hinzu, der einzige echte Leistungsindikator in der Liste. Weitere neue Metriken kommen nicht dazu.
- **Körperdaten-Index mit drei Achsen:** HRV 0,45, Schlaf 0,30, Ruhepuls 0,25. Fehlt mehr als ein Marker, gibt es keinen Index. Weil der Index rein gerechnet wird, ändern sich auch historische Werte. Readiness-Werte im Archiv bleiben stehen, der Index liest sie nicht mehr (Nachtrag zu [ADR-0006](../../../../docs/adr/0006-koerperdaten-index-gerechnete-zahl-neben-der-tagesform.md)).

**Aktivitäten** (im Garmin-Kontext: gleiche Quelle, gleicher Key, gleicher Hol-Lauf)
- **Das FIT wird beim Import geparst**, mit Garmins offiziellem JS-SDK `@garmin/fitsdk`. Nur das FIT hat Runden und Verläufe. Wer Strava-Niveau will (Runden prüfen, Höhenmeter, HF und Pace nachvollziehen), braucht es.
- **D1 `aktivitaet`** `(user_id, activity_id, date, data)` enthält die schlanke Form, aus der die Tools lesen:
  - Eckdaten aus der Suche
  - Session-Werte aus dem FIT (Training Effect, RPE/Feel, Laufdynamik, Leistung)
  - **Runden** aus den FIT-Lap-Messages
- **R2** enthält pro Aktivität das ZIP-Original, das rohe Detail-JSON und die **Verläufe** als spaltenweises JSON (1 Hz). Es wird **nichts vernichtet**. Ausgedünnt wird erst beim Abruf (`resolution`).
- Holen wie bei den Körperdaten: heute und gestern live, älteres aus dem Archiv, Lücken per Read-Through, der Cron holt im Nachlauffenster nach.
- **Tools** (englischer Name, deutscher `title`, mit Annotations nach #75):
  - `get_activities(from, to)`: Eckdaten und Runden. Das ist der Standard, Eckdaten allein reichen selten.
  - `get_activity(id, streams?, resolution?)`: eine Aktivität, optional mit Verläufen.
  - `get_training_load(from, to)` (historisch, heute `get_training_volume`): Umfang je Woche und Sportart, Zeit in HF-Zonen aus der Suche mitgeliefert. Darüber hinaus rechnet der Server nichts, die Deutung macht Claude.

**Erstbefüllung**
- Sie geht **1 Jahr** zurück für Körperdaten und Aktivitäten. Ein Jahr Aktivitäten mit FIT-Download sprengt das Subrequest-Budget eines `waitUntil`. Deshalb läuft sie über eine **Cloudflare Queue**, eine Nachricht pro Monat, idempotent und wiederholbar. Der Zustand bleibt beobachtbar wie heute. Älteres holt der Read-Through.

**Strava und Doku**
- Strava wird nicht angebunden. Die Annahme „das Ist kommt über Strava" (GLOSSARY-MAP, [finalsurge ADR-0001](../../../finalsurge/docs/adr/0001-nur-plan-keine-ist-daten.md), Verfahren) wird ersetzt: Das Ist liefert Garmin. Claudes eigener Strava-Connector bleibt optional für Beschreibungen und Social-Kontext.

**Staging** (bis Dezember 2026: dev)
- Gleicher Key wie prod. Das ist verifiziert unschädlich. Staging hat weiter keinen Cron, nur den Read-Through.

## Considered Options

- **Parallelbetrieb SSO und Key mit Migration:** verworfen. Bei einer Handvoll Athleten kostet ein Übergangspfad mehr, als er spart, und der SSO-Code ist die fragilste Stelle im System.
- **Nur JSON, kein FIT:** verworfen. Ohne FIT gibt es keine Runden und keine Verläufe. Eine 5×3-km-Einheit wäre dann nicht mehr prüfbar, und das wäre ein Rückschritt hinter Strava.
- **FIT erst beim Abruf parsen:** verworfen. Runden braucht jede Standardabfrage. Dann müsste jeder `get_activities`-Aufruf R2 lesen und parsen. Einmal beim Import parsen und das Ergebnis in D1 ablegen ist billiger und testbar.
- **Verläufe in D1:** verworfen. 4000 Records pro Einheit blähen das Archiv auf, und die Verläufe werden selten gelesen. R2 ist der Ort für große, selten gelesene Blobs.
- **Erstbefüllung über mehrere Cron-Läufe statt Queue:** verworfen. Der Athlet wartete Tage auf sein Jahr, und der Cron trüge zwei Aufgaben.

## Consequences

- Rund 950 Zeilen inoffizieller Auth-Code und ihre Tests verschwinden. Der fragile Seed-Login entfällt.
- Neue Bindings: R2-Bucket und Queue, je Umgebung.
- Jeder Athlet muss einmal einen Key anlegen und ihn je nach Laufzeit erneuern. Die Erinnerung übernimmt das System.
- Readiness und Hauttemperatur sind ab dem Umstieg Lücken. Für Altdaten bleibt das Archiv die Quelle.
- Die Bedingungen erlauben den Key nur dem Inhaber für eigene Tools. Bei uns trägt jeder Athlet seinen eigenen Key zu seinem eigenen Konto ein, für den persönlichen Gebrauch.

## Nachtrag (Issue #77): Umsetzung der Aktivitäten

Was bei der Umsetzung dazukam, weil die Entscheidungen oben es offenließen:

- **Abgefragte Tage** (`aktivitaet_tag` neben `aktivitaet`): Ein Tag ohne Aktivität hinterlässt keine Zeile. Ohne Markierung fragte jeder Read-Through über einen Ruhetag erneut bei Garmin nach. Markiert wird ein Tag erst, wenn alle seine Aktivitäten im Archiv sind.
- **Der Cron sucht das ganze Nachlauffenster ab**, nicht nur Lücken: Die Suche kostet einen Abruf, schon archivierte Aktivitäten werden nie wieder heruntergeladen, und eine spät synchronisierte Uhr fällt so trotzdem auf.
- **Ein Tool-Aufruf lädt höchstens 20 neue Aktivitäten** (je Detail + FIT), die neuesten zuerst. Eine Frage nach Monaten, die noch nicht im Archiv liegen, ließe den Chat sonst minutenlang warten. Der Rest bleibt offen, ein Hinweis sagt es, der nächste Aufruf holt weiter. Das Jahr füllt die Queue (#78).
- **`get_activity` liest nur das Archiv**: Die Id kommt aus `get_activities`, und dabei ist die Aktivität schon importiert.
- **Einheiten schon im Archiv**: Pace als `M:SS` je km, Kadenz in Schritten pro Minute (beim Laufen verdoppelt), Distanzen in km. Die Verläufe in R2 bleiben roh (m/s, m), umgerechnet und ausgedünnt wird beim Abruf.
- **Von Hand angelegte Aktivitäten** haben kein FIT. Sie werden mit Eckdaten und ohne Runden archiviert, die Session-Werte kommen dann aus der Suche.
- Der **download-service** antwortet auf `Accept: application/json` mit 406. Das ZIP wird mit `*/*` geholt.
- **Ein FIT, das sich nicht lesen lässt**, gilt nicht als gescheiterter Import. Sonst bliebe sein Tag für immer offen. Archiviert werden dann Eckdaten ohne Runden, das Original liegt trotzdem in R2. Ein gescheiterter Download wird dagegen wiederholt.
- **Die Erstbefüllung startet auch, wenn nur Aktivitäts-Tage offen sind.** Ihr Zustand beschreibt weiter nur die Körperdaten. Sonst bekäme ein Athlet, dessen Körperdaten der Cron längst gefüllt hat, seine 30 Tage Aktivitäten nie.
- **`get_training_load` (heute `get_training_volume`) sagt ausdrücklich, wenn seine Summen zu niedrig sind**, weil noch Aktivitäten aufgeschoben sind.
- Die Zeitraum-Tools heißen wie die übrigen `start_date`/`end_date` statt `from`/`to`.

## Nachtrag (Issue #78): Erstbefüllung über die Queue

- **Zuschnitt:** eine Nachricht je **Kalendermonat** mit offenen Tagen, die neuesten zuerst eingereiht. Ein Monat passt immer in ein *Stück* (vier Abrufe für die Körperdaten). Je Nachricht höchstens **25 neue Aktivitäten**; ein Monat mit mehr geht als neue Nachricht hinten in die Queue. Grob gerechnet kostet eine Nachricht mit 25 Aktivitäten rund 50 Abrufe bei Garmin, 75 R2-Puts, 25 D1-Writes, bis zu 31 Körperdaten-Upserts, die Markierungen und eine Handvoll KV-Zugriffe, zusammen etwa 250 Subrequests. Das bleibt unter der Grenze von 1000 Zugriffen auf Cloudflare-Dienste je Aufruf und weit unter den 15 Minuten Laufzeit eines Consumers. Ein Monat mit 40 Aktivitäten braucht zwei Nachrichten.
- **Reihenfolge und Takt:** `max_batch_size` 1, `max_concurrency` 1 — eine Nachricht nach der anderen, über alle Athleten. Wer hinter einem anderen eingereiht ist, wartet; bei einer Handvoll Athleten ist das der richtige Preis für ein Garmin ohne veröffentlichte Rate-Limits.
- **Wiederholung:** Das Ergebnis eines Monats entscheidet der Code, nicht die Queue: `retry` mit wachsender Pause (1, 2, 4 … höchstens 30 Minuten) bis zum achten Versuch, danach gilt der Monat als gescheitert. Ein 429 bei den Aktivitäten bricht den Monat sofort ab. Kein gültiger Key und ein abgelehnter Key beenden ihn ohne Wiederholung. `max_retries` (10) und die Dead-Letter-Queue fangen nur ab, was gar nicht beim Code ankommt (KV oder D1 nicht erreichbar).
- **Zustand:** ein Auftrag (`user:<id>:garmin:erstbefuellung`) und je Monat ein Stand (`…:<YYYY-MM>`), damit keine zwei Nachrichten denselben Schlüssel kurz nacheinander schreiben. Beide laufen nach 90 Tagen ab.
- **Sperre:** Ein laufender Auftrag sperrt einen zweiten, bis er fertig ist oder sich sechs Stunden lang nicht bewegt hat (dann *abgebrochen*, fortsetzbar). Die 15-Minuten-TTL entfällt. Ist ein jüngerer Auftrag im KV zu sehen, überspringt der Consumer die Nachrichten des älteren.
- **Der 30-Tage-Lauf über `waitUntil` (#81) entfällt.** Die Queue beginnt sofort mit dem laufenden Monat; ein paralleler Vorlauf hätte dieselben Tage doppelt bei Garmin angefragt.
- **Offene Tage** zählen seit #78 beide Datentypen über das ganze Jahr. Ein Bestandsathlet mit Körperdaten seit 2024, aber ohne Aktivitäten, sieht so auf der Startseite den Knopf, der sein Jahr nachholt.
- **Consumer am Provider vorbei, nicht über Nitro:** Nitros `queue`-Export gibt den Batch per `waitUntil` an einen Hook und kehrt sofort zurück. Die Queue hielte ihn dann für erledigt, bevor eine Nachricht quittiert ist. `worker/index.ts` ruft den Consumer aus `src/` deshalb direkt auf.
