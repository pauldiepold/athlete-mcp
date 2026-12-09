# Plan und Ist stehen nicht im Trainingsbuch, sondern werden beim Lesen dazugeholt

Status: accepted (Issue #86)

Das Trainingsbuch speichert nur, was Athlet und Claude **vereinbaren und deuten**: das vereinbarte Soll je Tag, Bewertungen, Meldungen und Entscheidungen. Der **Coach-Plan** (Final Surge) und das **Ist** (Garmin-Aktivitäten und Körperdaten) werden nicht hineinkopiert. `get_week` holt sie beim Lesen aus ihren Kontexten und stellt sie neben die Einträge der Woche. Eine Besprechung einer Aktivität ist ein Eintrag des Trainingsbuchs, der auf die Aktivität **verweist**. Sie steht nicht im Aktivitätsarchiv.

## Warum

In den Wochen der analysierten Bücher waren 10 bis 60 % aus Garmin, Strava und dem Coach-Plan abgeschrieben. Abschriften veralten (spät synchronisierte oder zusammengelegte Aktivitäten, nachträglich geänderte Workouts) und blähen jede Woche auf. Das Ist liegt seit Issue #77 ohnehin im eigenen D1-Archiv, eine Wochensumme kostet also keinen Aufruf bei Garmin. Das Aktivitätsarchiv gehört dem Garmin-Kontext und ist bewusst unveränderlich. Schrieben Athlet und Claude dort hinein, vermischten sich zwei Kontexte ([ADR-0001](./0001-athlete-mcp-ein-worker-mehrere-kontexte.md)), und ein Neuimport könnte Bewertungen überschreiben.

## Considered Options

- **Eigene Tabelle für Tageszeilen mit kopiertem Ist:** verworfen. Das wäre eine dritte Kopie neben Garmin und Archiv, und die Fassungen des vereinbarten Solls bekäme sie nur mit eigener Mechanik. Der Tag ist stattdessen eine Kern-Art des Trainingsbuchs.
- **Bewertung und Meldung als Spalten im Aktivitätsarchiv:** verworfen (Kontextgrenze, siehe oben).
- **Coach-Plan als Kopie im Trainingsbuch**, um ihn zu historisieren und gegen Ausfälle zu sichern: verworfen zugunsten eines Archivs im Final-Surge-Kontext (#87), in dem auch die anderen Tools lesen.
- **Strukturierte Messkorrekturen je Runde** (gültiger Wert, Artefakt, Kommentar): vorerst verworfen. Die Deutung steht als Text in der Bewertung, direkt neben der Aktivität. Dauerhafte Konventionen wie „Lap-Zeiten gelten auf der Bahn“ sind Regeln. Eine Struktur kommt erst, wenn Claude dieselbe Korrektur nachweislich immer wieder neu herleitet.

## Consequences

- `get_week` liest aus drei Kontexten. Fällt Final Surge aus, fehlt nur dessen Teil, mit Hinweis.
- Die Wochensumme einer Bahnwoche enthält die GPS-Distanz, nicht die korrigierte. Das ist bewusst hingenommen.
- Abgeleitete Spalten für Summen im Aktivitätsarchiv kommen mit #88.
