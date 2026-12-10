# Die Verfahrensantwort trägt die aktiven Grundlagen des Athleten

Status: accepted (Issue #86) — erweitert [ADR-0008](./0008-verfahren-ueber-den-connector-statt-installierter-skills.md). Dass das Verfahren über den Connector kommt, gilt weiter. Neu ist, dass die Antwort pro Athlet zusammengesetzt wird. Seit [ADR-0016](./0016-ein-laufendes-verfahren-statt-woche-und-saison.md) sind Woche und Saison ein Tool, `get_playbook`.

`get_playbook_week` und `get_playbook_season` liefern nicht mehr nur den Verfahrenstext, sondern hängen die **kompletten aktiven Grundlagen** des Athleten an. Dazu gehören alle Kern-Arten und freien Abschnitte, ohne Erledigtes und Verworfenes, sowie die Titel der gesperrten Einträge. Ein Aufruf zu Beginn des Gesprächs reicht, damit Claude weiß, wie es arbeitet *und* mit wem.

## Warum

Ein Verfahren wird nur aufgerufen, wenn Claude nach dieser Arbeitsweise arbeitet, und dann braucht es die Grundlagen immer: ohne Form, Block, Regeln und Beschwerden lässt sich keine Woche planen oder bewerten. Zwei Aufrufe nacheinander kosten Zeit und lassen den zweiten vergessen. Die Sperren gehören an genau diese Stelle: Eine Liste, die Claude erst abfragen muss, wird nicht befolgt. So war es bei der Sperrliste im Markdown, die vor jedem neuen Flag gelesen werden sollte.

## Considered Options

- **Nur den Verfahrenstext liefern**, die Daten über `get_training_profile`: verworfen (siehe oben).
- **Nur die steuernden Teile** (Regeln, Sperren, Konfiguration) mitliefern: verworfen, weil Claude ohne Form, Block und Beschwerden trotzdem den zweiten Aufruf bräuchte.

## Consequences

- Die Verfahren unter `src/steuerung/verfahren/` enthalten weiterhin nur Arbeitsweise. Was für alle Athleten gilt und bisher in den Grundlagen stand (allgemeine Analyse-Disziplin, Datenquellen, Analyse-Reihenfolge), wandert hinein. Was nur für einen Athleten gilt, ist dessen Regel.
- Die Antwort wächst mit den Grundlagen. Erledigte und verworfene Einträge fallen heraus, die Sperren sind auf zehn begrenzt. Die Größe wird nach dem Umbau an echten Daten geprüft.
- `get_training_profile` bleibt, um mitten im Gespräch neu zu lesen.
- Liegen noch Grundlagen im alten Format vor, trägt die Antwort stattdessen die Anleitung zum Umzug ([ADR-0014](./0014-umzug-der-grundlagen-durch-claude-statt-migrationsskript.md)).
