# Umzug der Grundlagen durch Claude statt Migrationsskript, alte Wochen bleiben Legacy

Status: accepted (Issue #86)

Für den Altbestand gibt es **kein Migrationsskript**. Liefert der Connector Grundlagen im alten Format, legt er eine ausführliche Anleitung bei, und Claude zerlegt sie im Gespräch in Einträge. Der Umzug ist **Pflicht**, bevor Claude mit den Grundlagen weiterarbeitet. Claude erklärt dem Athleten kurz, dass sich die Speicherung ändert, klärt mit wenigen einfachen Fragen nur echte Widersprüche und erledigt alles Übrige selbst. Die alte Fassung bleibt danach lesbar, wird aber nicht mehr mitgeliefert. **Alte Wochen werden nicht umgezogen**: Sie bleiben im alten Format lesbar, und neue Wochen entstehen ab der nächsten Woche im neuen Modell.

## Warum

Ein Skript könnte Markdown-Abschnitte nur mechanisch Arten zuordnen. Die eigentliche Arbeit ist inhaltlich: entscheiden, was eine Regel ist und was eine Beobachtung, welche von vier Ampel-Varianten gilt, was blockgebunden war, was allgemeine Arbeitsanweisung ist und ins Verfahren gehört. Das kann nur jemand, der das Buch liest, und an den Widersprüchen muss der Athlet beteiligt sein. Alte Wochen umzuziehen kostete viel und brächte wenig: Sie werden kaum noch gelesen, und eine halb umgezogene Woche wäre schlechter als eine alte.

## Considered Options

- **Migrationsskript:** verworfen (siehe oben).
- **Nebenbei umziehen**, Abschnitt für Abschnitt, wenn Claude ihn gerade anfasst: verworfen. Der Mischzustand dauert Wochen, und Regeln stünden halb im alten und halb im neuen Modell.
- **Den Umzug nur anbieten:** verworfen. Ein ablehnbarer Umzug hält zwei Modelle auf unbestimmte Zeit am Leben.

## Consequences

- Die Lese-Tools müssen Legacy-Grundlagen und Legacy-Wochen weiter ausliefern können, Wochen auch zusammen mit dem Ist aus dem Archiv.
- Der Umzug kostet einen oder mehrere Gesprächsabschnitte je Athlet, einmalig.
- Die Fachbegriffe des Modells (Art, Status, Sperre) sind für den Athleten unsichtbar. Er beantwortet Fragen zu seinem Training, nicht zum Datenmodell.
