# Final Surge MCP

Ein selbst-gehosteter MCP-Server, der Pauls vom Coach vorgegebenen Trainingsplan aus Final Surge bereitstellt, damit Claude ihn live lesen kann — auch vom Handy.

## Sprache

**Final Surge**:
Die externe Trainingsplattform, in der Pauls Coach die geplanten Workouts pflegt. Die einzige Quelle des *geplanten* Trainings; angebunden über ihre inoffizielle App-API.
_Vermeide_: FS, fs

**Coach**:
Der BTC-Coach, der den Trainingsplan in Final Surge schreibt. Autor des Vorgabetexts eines Workouts.

**Workout**:
Eine einzelne geplante Trainings-Vorgabe des Coaches für einen Tag (Datum + Vorgabetext + geplante Aktivitäten). Dieser Server liefert ausschließlich die *geplante* Seite — niemals den absolvierten Lauf.
_Vermeide_: Training, Einheit (für die Vorgabe)

**Zugangsdaten**:
E-Mail-Adresse und Passwort des Final-Surge-Kontos, die der Athlet unter `/einstellungen` selbst hinterlegt. Sie werden vor dem Speichern durch einen **echten Login** geprüft — ein Tippfehler fällt im Formular auf und nicht Tage später an leeren Plandaten. Anders als bei Garmin bleiben sie liegen, weil die App-API keinen Refresh-Token kennt; vorerst im Klartext im KV, was aufgeschoben und nicht übersehen ist (Issue #35).
_Vermeide_: Credentials, Account-Daten

**Login-Grund**:
Warum ein Login gescheitert ist — `zugangsdaten` (Final Surge hat den Athleten abgelehnt) oder `nicht_erreichbar` (Final Surge hat *uns* abgelehnt oder geschwiegen). Die einzige Unterscheidung, die für ihn einen Unterschied macht: prüfen oder abwarten. Ein falsches Passwort meldet Final Surge als HTTP 200 mit `success: false`, nicht als 401 — die Einordnung hängt deshalb am Feld, nicht am Status.

**Absolvierter Lauf**:
Das tatsächlich gelaufene Ergebnis. Liegt außerhalb dieses Kontexts — es kommt seit [shared/garmin/ADR-0004](../garmin/docs/adr/0004-garmin-personal-api-aktivitaeten-statt-strava.md) aus Garmin (*Aktivität*, siehe [Garmin](../garmin/GLOSSARY.md)). Final Surge liefert die Ist-Daten zwar mit, sie werden aber bewusst verworfen: Plan und Ist werden nicht vermischt.

**Ruhetag**:
Ein Workout, dessen Aktivität den `activity_type_name` „Ruhetag" trägt (Account-Sprache Deutsch). Markiert einen geplanten Ruhetag — kein Lauf.
_Vermeide_: Rest Day

**Fokus**:
Die Trainingszone/-art eines Workouts, aus `activity_sub_type_name` (z. B. „VO2 Max", „Subthreshold", „Regenerations-Lauf", „Test-Race"). Die semantische Einordnung der Vorgabe.

**Wettkampf**:
Ein Renn-/Event-Termin im Plan. Erscheint in der API als Workout mit `activity_type_name` „Anderes" und Fokus „Termin" (z. B. „BBM 3.000m", „Más 5k Invitational"). Gehört zum Plan und wird **nicht** herausgefiltert, obwohl es kein Lauf-Workout ist.
_Vermeide_: Termin (außerhalb des API-Feldnamens)
