# Garmin

Stellt die täglichen **Körperdaten** der Athleten aus Garmin Connect bereit, damit Claude den physiologischen Zustand neben dem Trainingsplan lesen kann — und seit Issue #77 die absolvierten **Aktivitäten**, das Ist, mit Runden und Verläufen. Angebunden seit [ADR-0004](./docs/adr/0004-garmin-personal-api-aktivitaeten-statt-strava.md) über die offizielle **Garmin Personal API** mit einem Key, den jeder Athlet selbst anlegt — vorher über die inoffizielle Connect-App-API mit SSO-Login. Archive-first in D1 (siehe [ADR-0001](./docs/adr/0001-koerperdaten-live-api-archive-first.md)); die großen Teile der Aktivitäten liegen in R2.

## Sprache

**Körperdaten**:
Die täglichen physiologischen Messwerte eines Athleten aus Garmin (HRV-Status, Schlaf, Ruhepuls, Stress/Body Battery, VO2max). Der dritte Datentyp neben dem geplanten *Workout* (Final Surge) und der absolvierten *Aktivität* — und keiner von beiden, obwohl die Aktivität aus derselben Quelle kommt. Training Readiness und Hauttemperatur gehörten bis ADR-0004 dazu; die Personal API liefert sie nicht, Altzeilen im Archiv tragen sie weiter.
An Claude gehen sie standardmäßig **kompakt**: je Tag eine Zeile (Ruhepuls, HRV, Schlaf, Stress, Body Battery, ohne VO2max), dieselbe in `get_week` und `get_body_metrics` (`koerperdatenZeile.ts`); das volle JSON nur mit `details`.
_Vermeide_: Wellness, Gesundheitsdaten, Vitaldaten, Metriken

**Tagesform**:
Die *interpretierte* Lesart der Körperdaten — die abgeleitete Einschätzung „wie erholt/belastbar bin ich heute", die im Chat aus Plan, Kontext und Körperdaten entsteht. Weiterhin **nicht implementiert**; hier benannt, damit die Ebene einen festen Namen hat. Ausdrücklich **nicht** der *Körperdaten-Index*: der ist gerechnet, die Tagesform ist gedeutet, und der Index ist ihr Rohmaterial, keine Vorwegnahme. Siehe [ADR-0006](../../docs/adr/0006-koerperdaten-index-gerechnete-zahl-neben-der-tagesform.md).
_Vermeide_: Readiness (für die abgeleitete Gesamteinschätzung), Recovery-Score, Körperdaten-Index (für die Deutung)

**Körperdaten-Index**:
Eine mechanisch aus drei Markern gerechnete Zahl von 0 bis 100 (HRV 45 %, Schlaf 30 %, Ruhepuls 25 %) — der schnelle Gesamteindruck auf der Verlaufsfläche. **Gerechnet, nicht gedeutet**: zu jedem Index gehört die Aufschlüsselung, aus welchen Punkten und Gewichten er entstanden ist, und die Oberfläche zeigt ihn als Rechnung, nie als Urteil. Fehlt ein Marker, tragen die übrigen seinen Anteil renormalisiert mit; fehlt mehr als einer, gibt es keinen Index — eine Lücke statt einer Schätzung. Bis ADR-0004 war der Morgenwert der Training Readiness eine vierte Achse (35/25/20/20); weil der Index nirgends gespeichert wird, gilt die neue Rechnung auch rückwirkend. Die Kalibrierung ist eine Setzung und liegt an genau einer Stelle (`koerperdatenIndex.KALIBRIERUNG`). Nicht die *Tagesform*, siehe [ADR-0006](../../docs/adr/0006-koerperdaten-index-gerechnete-zahl-neben-der-tagesform.md).
_Vermeide_: Tagesform, Readiness-Score, Score (ohne Angabe, welcher gemeint ist)

**Beitrag (einer Achse)**:
Was ein einzelner Marker zum Körperdaten-Index eines Tages beisteuert: seine Punkte (0–100), sein an diesem Tag geltendes Gewicht und beides multipliziert. Die Beiträge summieren sich zum Index — die Aufschlüsselung ist Teil des Modul-Vertrags, damit an der Oberfläche steht, welcher Marker heute nach unten zieht.

**Nachlauffenster**:
Die letzten 14 Tage, die der tägliche Cron bei jedem Lauf auf fehlende Archivzeilen prüft und nachholt — der Mechanismus, der die Historie lückenlos hält, ohne dass jemand eingreifen muss. Kostet im Normalbetrieb nichts, weil ein vorhandener Tag nicht abgerufen wird. Ausdrücklich **begrenzt**: was länger zurückliegt, ist Sache eines bewussten Backfill-Laufs, nicht eines immer größeren Fensters. Siehe [ADR-0003](./docs/adr/0003-koerperdaten-cron-nachlauffenster.md).
_Vermeide_: Retry, Backfill (der ist der manuelle, unbegrenzte Lauf)

**Erstbefüllung**:
**Ein Jahr** Körperdaten und Aktivitäten (heute eingeschlossen), geholt nach dem Hinterlegen des *Personal API Keys* und auf Knopfdruck des Athleten — damit das Dashboard nicht bis zum nächsten Cron-Lauf leer bleibt und Claude eine Saison einordnen kann (Issue #78, ADR-0004). Sie füllt, was ein Konto noch nicht hat — anders als das *Nachlauffenster* frischt sie nichts auf: **ein Tag mit Archivzeile bzw. als *abgefragter Tag* markiert wird nie erneut abgerufen**, eine archivierte Aktivität nie erneut heruntergeladen. Daran hängt ihre Idempotenz.
Sie läuft über eine **Cloudflare Queue** (`ERSTBEFUELLUNG_QUEUE`, Producer und Consumer im selben Worker): **eine Nachricht je Kalendermonat** mit offenen Tagen, **die neuesten zuerst** eingereiht, abgearbeitet **eine nach der anderen** (`max_batch_size` 1, `max_concurrency` 1). Ein Monat holt seine Körperdaten in einem *Stück* über den *Hol-Lauf* und danach höchstens 25 neue Aktivitäten (`ERSTBEFUELLUNG_AKTIVITAETEN_JE_NACHRICHT`); hat er mehr, geht er als neue Nachricht hinten in die Queue (*Fortsetzung*, kein Fehlversuch). Scheitert etwas, wiederholt die Queue den Monat mit wachsender Pause (1 Minute, verdoppelt, höchstens 30) bis zum achten Versuch (`ERSTBEFUELLUNG_VERSUCHE`); ein 429 bei den Aktivitäten bricht den Monat sofort ab, statt die übrigen in dasselbe Limit zu schicken. Kein gültiger Key oder ein von Garmin abgelehnter beendet den Monat ohne Wiederholung. Stürzt der Lauf selbst ab (OOM, CPU, Wall-Timeout), wiederholt die Queue nach `retry_delay` (300 s) statt sofort.
Beobachtbar ist sie über **zwei Arten von KV-Einträgen**, damit nie zwei Nachrichten kurz nacheinander denselben Schlüssel schreiben (KV nimmt einen Schreibvorgang je Sekunde und Schlüssel): den **Auftrag** `user:<id>:garmin:erstbefuellung` (Beginn und Monate, einmal beim Anstoßen geschrieben) und je Monat seinen **Stand** `user:<id>:garmin:erstbefuellung:<YYYY-MM>` (`wartet`/`fertig`/`gescheitert`, Versuche, Zähler). Daraus entsteht der Fortschritt (Monate fertig/gescheitert von gesamt), den Startseite und Knopf zeigen; der Lauf ist `laeuft`, `fertig`, `gescheitert` (kein Monat kam durch) oder `abgebrochen`. Beide Einträge laufen nach 90 Tagen ab.
**Die Sperre** ist der laufende Auftrag selbst: Solange Monate offen sind und sich in den letzten sechs Stunden etwas bewegt hat (`ERSTBEFUELLUNG_STILLSTAND_MS` — großzügig, weil der Consumer alle Athleten nacheinander bedient), reiht ein zweiter Anstoß nichts ein. Danach gilt der Lauf als *abgebrochen*, und ein Klick setzt fort — mit genau den Monaten, in denen noch etwas fehlt. Die 15-Minuten-TTL von vorher passte nicht mehr zu einem Lauf, der eine Stunde dauern darf. Kein Mutex (KV hat kein CAS): Ein Doppelklick im Konsistenzfenster reiht schlimmstenfalls jeden Monat zweimal ein, und die zweite Nachricht findet im stark konsistenten D1 nichts mehr zu tun; ist der jüngere Auftrag im KV zu sehen, überspringt der Consumer die Nachrichten des älteren nur für die Monate, die der jüngere **selbst enthält**. Ein schmaler Auftrag des Lesepfads für einen anderen Monat löst sie nicht ab — sonst fiele ein Monat still weg, obwohl dem Athleten „in einer Stunde noch einmal“ gesagt wurde.
Die 30 Tage über `waitUntil` mit höchstens 15 Aktivitäten (Issue #81) sind **entfallen**, nicht zum Vorlauf geworden: Die Queue beginnt sofort mit dem laufenden Monat, und ein paralleler Hintergrundlauf über dieselben Tage hätte nur doppelt bei Garmin gefragt. Ihr Zustand von vor der Queue (`laeuft`/`fertig`/`gescheitert` ohne Monate) gilt als keiner.
_Vermeide_: Backfill (das ist das lokale CLI), Nachlauf, Import, Sync

**Lesen mit Lücken** (Auslöser der *Erstbefüllung*, Issue #113):
Ein Tool-Aufruf (`get_training_volume`, `get_activities`, `get_week`) holt je Abruf höchstens `IMPORT_JE_ABRUF` Aktivitäten; die Tage, die sein Budget nicht mehr erreicht (aufgeschoben oder gar nicht gesucht), sind die **offenen Tage** des Aufrufs. Liegen sie im Fenster der *Erstbefüllung*, stößt der Lesepfad sie an (`starteNachladen`, Producer ist die Nitro-Route des MCP-Tools; beide Anstoß-Adapter, Lesepfad und Weboberfläche, stehen in `erstbefuellungAnstoss`, die Queue holt `erstbefuellungQueue` an einer Stelle) — für genau die Monate, in denen offene Tage liegen. Er teilt die Sperre mit dem Knopf und stört dessen Fälle nicht: **läuft** ein Lauf, wird nichts eingereiht; ein **gescheiterter** Lauf wird nicht ungefragt wiederholt (der Knopf der Startseite bleibt der Weg); ein **abgebrochener** wird wie bei einem Klick mit *allen* offenen Monaten fortgesetzt, nie mit einem auf die gefragten Monate verengten Auftrag, der den abgebrochenen im KV ersetzte; nach einem **fertigen** oder gar keinem Lauf ersetzt ein schmaler Auftrag den alten. Ohne gültigen Key passiert nichts, ebenso bei Tagen jenseits des Jahres — dort gilt weiter „noch einmal abrufen". Die Antwort kennzeichnet **jede betroffene Woche einzeln** (`unvollständig (n Tage noch nicht geholt)` an der Summe) und sagt Claude, dass der Rest im Hintergrund kommt (bis etwa eine Stunde), dass es dem Athleten das in **einem** Satz sagt, er in etwa einer Stunde noch einmal fragen kann und ein erneuter Abruf jetzt nichts bringt.

**Verschleppte Tage**:
Die offenen Tage des *Erstbefüllungs*-Fensters (ein Jahr, Körperdaten **oder** Aktivitäten fehlen), die **außerhalb** des *Nachlauffensters* liegen — das Jahr minus dem, was der nächtliche Cron ohnehin nachholt. Der Unterschied ist der zwischen „wird morgen früh von selbst voll" und „bleibt leer, bis jemand drückt": Ein fehlender Tag von gestern ist der Normalfall, Tage jenseits der 14 erreicht nur noch der Knopf des Athleten (oder ein Backfill von Hand). Deshalb hängt die Frage, ob eine Fläche ein löchriges Fenster überhaupt **anspricht**, an dieser Zahl und nicht an den offenen Tagen (Issue #67) — sonst meldete sie an den meisten Morgen etwas und wäre Tapete. Seit Issue #78 zählen die Aktivitäten mit: So sieht ein Bestandsathlet, dessen Körperdaten der Cron seit 2024 füllt, dem aber das Jahr Aktivitäten fehlt, auf der Startseite den Knopf, der es nachholt. Wie viel ein Klick dann zu tun hätte, sagen weiterhin die offenen Tage: Geholt wird jeder von ihnen, auch die innerhalb des Fensters.
_Vermeide_: alte Lücken, unheilbare Tage

**Fehlende Tage**:
Was in einem Zeitraum im Archiv fehlt, je Datentyp (`fehlendeTage`): Körperdaten-Tage ohne Zeile, Aktivitäts-Tage ohne Markierung. Davon zu trennen sind die **offenen Tage** eines Tool-Aufrufs — die Tage, die sein Budget nicht mehr geholt hat; sie kommen aus dem Read-Through und stoßen das Nachladen an.

**Hol-Lauf**:
Eine Liste von Tagen für einen Athleten bei Garmin holen und ins Archiv schreiben — das Stück, das *Nachlauffenster* und *Erstbefüllung* gemeinsam haben und das seit Issue #55 an genau einer Stelle steht (`koerperdatenHolLauf`). Dazu gehört: die Tage zu *Stücken* zusammenfassen und sequentiell holen, gescheiterte Tage sammeln statt abbrechen, bei einem abgelehnten Key abbrechen (`keyAbgelehnt` in der Bilanz), ein Rate-Limit (429) als `rateLimit` in der Bilanz melden — die Erstbefüllung schickt dann nicht auch noch die Aktivitäten in dasselbe Limit —, den Fehler-Marker **asymmetrisch** setzen und eine Bilanzzeile loggen. Ausdrücklich **nicht** dazu gehört, *welche* Tage geholt werden — das ist der fachliche Kern der beiden Läufe und bleibt bei ihnen. Ein Lauf, dessen Client gar nicht erst entsteht (kein gültiger Key), **wirft**: Das ist kein gescheiterter Tag, sondern ein Lauf, der nicht stattfindet, und die beiden Aufrufer hinterlassen dafür verschiedene Spuren (Cron-Bilanz gegen KV-Zustand). Das lokale *Backfill*-CLI bleibt außen vor — ihm sieht ein Mensch zu, deshalb ist Rechenschaft dort eine Fortschrittszeile pro Tag statt eines Markers.
_Vermeide_: Sync, Job, Batch

**Leerer Tag**:
Eine Archivzeile, deren sämtliche Blöcke `null` sind — Garmin wurde gefragt und hatte für diesen Tag nichts (keine Uhr getragen). Zu unterscheiden von der **fehlenden** Zeile, bei der niemand nachgesehen hat: die eine beendet das Nachfragen, die andere löst es aus. Weil eine spät synchronisierte Uhr denselben Zustand erzeugt, wird ein leerer Tag noch 3 Tage lang erneut angefragt und danach geglaubt.
_Vermeide_: Lücke (für die leere Zeile), fehlender Tag

**HRV-Status**:
Garmins über mehrere Nächte gemittelte Herzfrequenzvariabilität samt Einordnung (z. B. „ausgeglichen"). Ein einzelner Körperdaten-Wert, nicht die Tagesform selbst.

**Körperdaten-Serie**:
Ein einzelner Körperdaten-Wert über einen Zeitraum, aufgereiht auf die **dichte Kalender-Achse** des Zeitraums — ein Wert je Tag, ein `null` je Tag ohne Messung. Die Form, in der die Verlaufs-Oberfläche Körperdaten liest (`koerperdatenSerien`). Eine Lücke bleibt eine Lücke: nie fortgeschrieben, nie interpoliert, auch nicht durch ein rollierendes Mittel.
_Vermeide_: Zeitreihe (im Repo für die dichten Intraday-Messkurven reserviert, die wir laut [ADR-0002](./docs/adr/0002-koerperdaten-intraday-ereignisbasiert.md) gar nicht archivieren)

**Stück**:
Ein zusammenhängender Zeitraum von höchstens 31 Tagen, den ein einzelner Abruf bei der Personal API abdeckt — vier Range-Endpunkte (Dailies, Schlaf, HRV, VO2max), egal ob für einen Tag oder einen Monat. Die 31 sind die Grenze der Schlaf-Summaries, der engste Endpunkt bestimmt die Größe. Hol-Lauf, Read-Through und Backfill zerlegen ihre gebrauchten Tage in Stücke (`zeitraumStuecke`); dazwischenliegende, schon archivierte Tage werden mitgeholt, aber **nicht** geschrieben — eine Altzeile bleibt, wie sie ist. Scheitert ein Abruf, scheitern alle gebrauchten Tage seines Stücks gemeinsam.
_Vermeide_: Batch, Chunk (im Gespräch)

**Personal API Key**:
Der Schlüssel, den ein Athlet in Garmin Connect selbst anlegt (Laufzeit 30, 90, 180 oder 365 Tage) und unter `/einstellungen` hinterlegt — die einzige Berechtigung dieses Systems bei Garmin, rein lesend. Beim Hinterlegen wird er einmal gegen ein *Token* getauscht; nimmt Garmin ihn nicht an, wird er nicht gespeichert. Sein **Ablaufdatum** verrät Garmin nicht: Es wird aus der Laufzeit gerechnet, die der Athlet beim Hinterlegen auswählt (ohne Vorauswahl, damit die Erinnerung zum Key passt). Liegt in `user:<id>:garmin` als `{ key, ablauf, token, token_ablauf }`. Ein Eintrag ohne `key` ist ein DI-Bündel von vor dem Umstieg und gilt als *nicht verbunden* — harter Schnitt, nicht migriert. Ebenso einer ohne lesbares `ablauf`: Unser Hinterlegen schreibt das Datum immer, und Oberfläche wie Tools sollen über denselben Eintrag gleich urteilen (Issue #79). Ist das Datum vorbei, ist die Verbindung *kaputt*, ohne dass ein Aufruf scheitern musste.
_Vermeide_: Token (für den Key), Passwort, Zugangsdaten

**Token**:
Das JWT, das der Personal API Key gegen `POST …/personal-api-key/token` eintauscht — 24 h gültig, kein Refresh-Token. Getauscht wird erst bei Bedarf und neu, sobald weniger als eine Stunde übrig ist (`GarminTokenQuelle`). Ein 401 mitten im Abruf löst genau einen erzwungenen Neu-Tausch aus; scheitert der, hat Garmin den Key abgelehnt (`GarminKeyUngueltig`), und der Fehler-Marker trägt den Satz, der zu einem neuen Key schickt — nicht den allgemeinen. Ein zweites Token entwertet das erste nicht, deshalb braucht der Tausch keine Sperre, und dev und prod können denselben Key nutzen.
_Vermeide_: Session, DI-Token

**Ablauf-Hinweis**:
Die Erinnerung ab `ABLAUF_HINWEIS_TAGE` Tagen vor dem gerechneten Ablauf des Personal API Keys — auf der Startseite (neben dem Verbindungs-Hinweis, bewusst nicht gelb: die Verbindung trägt ja noch) und als eigene Zeile in den Antworten der Garmin-Tools, damit Claude den Athleten anspricht. Nach dem Ablauf verschwindet er; dann meldet die unterbrochene Verbindung dasselbe deutlicher. Die Rechnung und die Sätze über das Datum liegen in `keyAblauf`, damit Server und Browser denselben Tag meinen und ihn gleich nennen; die Zahl der Tage steht nur in der Konstante.
_Vermeide_: Warnung, Ablauf-Warnung

**VO2max**:
Garmins geschätzte maximale Sauerstoffaufnahme beim Laufen (`vo2MaxPreciseValue` aus `metrics-service/…/maxmet/daily`) — seit ADR-0004 in den Körperdaten, der einzige Leistungsindikator darin. Garmin schätzt ihn nur nach manchen Einheiten neu; an den übrigen Tagen ist er `null` und wird **nicht** fortgeschrieben. Die Verlaufsfläche zeigt ihn deshalb als Punkte, die Wochenliste den jüngsten Wert der Woche statt eines Mittels.

**Training Readiness** *(historisch, bis ADR-0004)*:
Garmins eigener Score (0–100) aus Schlaf, Erholung, HRV und Belastung. **Kein Tageswert**: Garmin rechnet ihn mehrfach am Tag neu — nach dem Aufwachen, nach einer Aktivität — und jede Neuberechnung trägt ihren eigenen Zeitpunkt und Auslöser. Ein Score nach dem Abendtraining ist deshalb nicht mit einem Morgen-Score vergleichbar. Rohwert der Quelle, nicht unsere abgeleitete *Tagesform*. Die Personal API liefert ihn nicht; Altzeilen im Archiv tragen ihn weiter und bleiben lesbar, Serien und Index lesen ihn nicht mehr.

**Morgenwert der Training Readiness** *(historisch, bis ADR-0004)*:
Der Score genau des Readings mit dem Auslöser `AFTER_WAKEUP_RESET` — der einzige, der sich über Tage hinweg vergleichen lässt, und damit der Wert, der in einen Verlauf gehört. Ein Tag ohne ein solches Reading (auch: ältere Readings, die gar keinen Auslöser tragen) ist eine **Lücke**; das früheste Reading des Tages ersatzweise zu nehmen, würde genau die Vermischung wiederherstellen, die [ADR-0002](./docs/adr/0002-koerperdaten-intraday-ereignisbasiert.md) beseitigt hat.
_Vermeide_: Tages-Readiness, Readiness-Score (ohne Angabe, welches Reading gemeint ist)

**Akute Last** *(historisch, bis ADR-0004)*:
Garmins `acuteLoad`, gelesen vom **spätesten** Reading eines Tages — der Tagesendstand. Kam mit den Readiness-Readings und ist mit ihnen entfallen; in der Wochenliste steht an ihrer Stelle der VO2max.

**Wochen-Key**:
Der Schlüssel `YYYY-Www`, unter dem die [Steuerung](../steuerung/CONTEXT.md) ihre *Wochen* ablegt und den sie streng validiert. `isoWoche` rechnet einen Körperdaten-Tag darauf um — die einzige Stelle, an der ein Tag seine Woche erfährt. Das Jahr darin ist das **Wochen-Jahr**, nicht zwingend das Kalenderjahr des Tages: nach ISO 8601 entscheidet der Donnerstag der Woche, weshalb ein 1. Januar oft noch in die letzte Woche des Vorjahres fällt. Ein falsch gerechneter Schlüssel wirft nicht, er verbände den Tag still mit dem falschen Wocheneintrag.
_Vermeide_: Kalenderwoche (mehrdeutig zwischen Nummer und Schlüssel), KW-Nummer

**Body-Battery-Bilanz**:
Geladen minus verbraucht über einen Tag. Positiv an einem Ladetag, negativ an einem Zehrtag. Fehlt eine der beiden Seiten, ist die Bilanz eine Lücke — eine fehlende Seite als Null zu rechnen würde einen Tag erfinden.

**Aktivität**:
Eine absolvierte Einheit aus Garmin — das **Ist** (Issue #77, ADR-0004). In D1 (`aktivitaet`, je `activity_id`) liegt die schlanke Form, aus der die Tools lesen (`formatAktivitaet`): Eckdaten aus der Aktivitätssuche (Typ, lokaler Start, Distanz, Zeit, Pace, Höhenmeter, Ø/Max-HF, Kadenz, Leistung, Kalorien, die Zeit in HF-Zonen), Werte der Uhr aus der Session des FIT (Training Effect aerob/anaerob, RPE/Feel, NP, Laufdynamik) und die *Runden*. In R2 liegen daneben das FIT-ZIP, das rohe Detail-JSON und die *Verläufe* — vernichtet wird nichts. Ihr **Tag** ist das lokale Datum des Starts. Eine einmal archivierte Aktivität wird nie wieder heruntergeladen. Die **Sportart** (`sport`) ist die grobe des FIT (Laufband und Halle sind `running`), ohne FIT aus Garmins Typ abgeleitet — nach ihr fasst `get_training_volume` zusammen.
Einheiten wie in den Verfahren: km, Pace als `M:SS` je km, Kadenz in **Schritten pro Minute** (das FIT zählt beim Laufen je Bein und wird verdoppelt, beim Rad nicht).
_Vermeide_: Lauf (es gibt auch Krafttraining), Workout (das ist der Plan aus Final Surge), absolvierter Lauf (Strava)

**Runde**:
Eine Lap-Message aus dem FIT-Original — so, wie die Uhr sie aufgezeichnet hat, automatisch je km oder je Schritt eines Workouts: Distanz, Zeit, Pace, Ø/Max-HF, Kadenz, Leistung, Höhenmeter und Garmins Einordnung (`intensity`: `warmup`, `active`, `rest`, `cooldown`, `interval`). Nur das FIT kennt sie; das Detail-JSON fasst sie nach Typ zusammen und taugt deshalb nicht. Runden kommen bei jeder Aktivität mit, weil eine Schlüsseleinheit ohne sie nicht prüfbar ist.
_Vermeide_: Split (Garmins `splitSummaries` sind etwas anderes), Lap (im Gespräch)

**Verlauf**:
Eine Messgröße einer Aktivität über die Zeit (HF, Geschwindigkeit, Höhe, Kadenz, Leistung, Distanz), aus den 1-Hz-Records des FIT. Liegt **spaltenweise** und in voller Auflösung in R2 und wird erst beim Abruf ausgedünnt (`get_activity` mit `streams`, gemittelt auf `resolution` Punkte, Default 500). GPS gehört nicht dazu — das bleibt im Original.
_Vermeide_: Stream (im Gespräch), Zeitreihe (reserviert, siehe *Körperdaten-Serie*), Körperdaten-Serie

**Abgefragter Tag**:
Ein Tag, dessen Aktivitäten vollständig im Archiv sind (`aktivitaet_tag`). Nötig, weil ein Tag ohne Aktivität — der Normalfall — anders als ein *leerer Tag* der Körperdaten keine Zeile hinterlässt; ohne die Markierung fragte jeder Read-Through über einen Ruhetag erneut bei Garmin. Scheitert der Import einer Aktivität oder wird er aufgeschoben, bleibt ihr Tag **offen** und wird beim nächsten Abruf wieder versucht. Markiert wird **fortlaufend** (Issue #81): ein Tag ohne neue Aktivität gleich nach der Suche, einer mit neuen, sobald die letzte davon geschrieben ist — ein abgebrochener Lauf hinterlässt so seinen Fortschritt statt gar nichts. Heute und gestern holt der Read-Through trotzdem immer live, und der Cron sucht jeden Morgen das ganze *Nachlauffenster* ab, unabhängig von Markierungen — die Suche kostet einen Abruf, und so fällt auch eine spät synchronisierte Uhr auf.
_Vermeide_: geprüfter Tag, Sync-Marker

**Import** (einer Aktivität):
Detail-JSON und FIT-ZIP holen (ein FIT, das Garmin mit 404/410 verweigert, gilt wie „kein FIT“: Eckdaten ohne Runden, der Tag zählt als abgefragt), das FIT parsen, die schlanke Form in D1 und die Blobs in R2 schreiben (`importiereAktivitaeten`) — die gemeinsame Stelle von Read-Through, Cron und Erstbefüllung. Das Gegenstück zum *Hol-Lauf* der Körperdaten, aber bewusst **kein** Hol-Lauf: Er setzt keinen Fehler-Marker. Ein Tool-Aufruf lädt höchstens 20 neue Aktivitäten herunter (`IMPORT_JE_ABRUF`), eine Nachricht der Erstbefüllung höchstens 25, die neuesten zuerst; der Rest bleibt offen, ein Hinweis sagt es, und der nächste Aufruf holt die nächsten. Ist dieses Budget verbraucht, sucht der Aufruf auch nicht weiter bei Garmin (Issue #81) — die älteren Stücke bleiben offen, statt für nichts Subrequests zu kosten. Der Aktivitäts-Teil des Crons setzt keinen Fehler-Marker und färbt dessen Bilanz nicht — er loggt und wird beim nächsten Lauf wiederholt. Die Erstbefüllung setzt ihn nur bei einem abgelehnten Key und wiederholt sonst den Monat.
_Vermeide_: Sync, Backfill

**Höchstspanne**:
Wie viele Tage ein Aufruf eines Zeitraum-Tools höchstens umfasst (`HOECHSTSPANNE_TAGE`, Issue #81): ein Jahr für Körperdaten und Aktivitäten (366 Tage), zwei für `get_training_volume` (731). Darüber wird **vorn gekappt** — das Ende bleibt, weil nach den jüngsten Tagen gefragt wird — und ein Hinweis vor den Daten sagt, welcher Zeitraum tatsächlich geliefert ist; kein Fehler, damit Claude mit dem Ergebnis weiterarbeiten kann. Davor prüft das Schema, dass jedes Datum `YYYY-MM-DD` und ein echter Kalendertag ist, und ein Start nach dem Ende wird abgelehnt.
_Vermeide_: Limit (ohne Angabe, welches — es gibt daneben das Import-Budget je Abruf)

**SSO-Widget-Flow, DI-Bündel, MFA-Zwischenzustand** *(entfallen mit ADR-0004)*:
Der inoffizielle Login bei Garmin (`/sso/embed` → `/sso/signin` → Service-Ticket → Tausch bei `diauth.garmin.com`), das daraus gespeicherte Token-Bündel (`di_token`, `di_refresh_token`, `di_client_id`) und der kurzlebige Zwischenzustand einer offenen Zwei-Faktor-Abfrage (`garmin:mfa:<handle>`). Alles samt Code und Tests entfernt; ersetzt durch *Personal API Key* und *Token*. Alte DI-Bündel können noch unter `user:<id>:garmin` liegen und gelten als nicht verbunden — erkannt am `di_token` (`deuteGarminEintrag`), damit Verfahren und Einstellungen den Bestandsathleten sagen können, *warum* sie neu verbinden müssen (Issue #82, `Verbindung.vorUmstieg`); `user:<id>:garmin:profile` (der `display_name` für den alten Schlaf-Endpunkt) wird beim Hinterlegen eines Keys gelöscht.
