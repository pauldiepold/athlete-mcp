# Claude ist der einzige Schreiber des Trainingsbuchs, das Web zeigt nur an

Status: accepted (Issue #86) — löst das **Browser-Editing** aus [ADR-0004](./0004-eigenstaendiges-nuxt-frontend-monorepo-browser-editing.md) für das Trainingsbuch ab. Nuxt als Weboberfläche und der direkte Modul-Import aus `src/` gelten weiter.

Das Bearbeiten von Grundlagen und Wochen im Browser fällt ersatzlos weg. Das Trainingsbuch wird nur noch über den Connector geschrieben, von Claude im Gespräch mit dem Athleten. Das Web zeigt die Einträge an, die Fassungen eines Eintrags eingeschlossen.

## Warum

Das Browser-Editing wurde nach Kenntnis des Betreibers von niemandem genutzt. Mit dem Modell aus [ADR-0010](./0010-trainingsbuch-aus-eintraegen-mit-fassungen.md) wäre es zudem teuer geworden: ein Formular je Art, Statuswechsel, Block-Bezüge, und das alles neben der Logik, die Claude ohnehin bedient. Gleichzeitig entfällt der Grund für Last-Write-Wins. Ein Schreiber braucht keine Konfliktregel.

## Considered Options

- **Bearbeiten pro Eintrag im Web behalten**, mit Fassungen als Schutz vor Überschreiben: verworfen. Das ist sauber, aber Aufwand für eine Funktion ohne Nutzer.
- **Legacy-Markdown weiter im Browser bearbeitbar lassen:** verworfen, weil ein Schreibweg an Claude vorbei genau den Verlust ermöglicht, den das neue Modell verhindern soll.

## Consequences

- [GLOSSARY-MAP.md](../../GLOSSARY-MAP.md) und das Glossar des Trainingsbuchs sprechen nicht mehr von „Mensch und Agent schreiben dasselbe Objekt“.
- Ein *Warum* ist damit immer Pflicht ab der zweiten Fassung. Die Ausnahme „freiwillig im Web“ ist hinfällig.
- Soll das Bearbeiten im Browser wiederkommen, ist das ein neuer Schreibweg mit eigener Entscheidung, keine Rücknahme.
