# Trainingsbuch aus Einträgen mit Fassungen statt Markdown, das als Ganzes geschrieben wird

Status: accepted (Issue #86, nach der Analyse in #71) — löst den Teil „ganze Objekte werden überschrieben“ aus [ADR-0002](./0002-steuerung-eigenes-write-modell-in-d1.md) ab. D1 als Speicherort gilt weiter.

Grundlagen und Wochen sind keine zwei Markdown-Dokumente mehr, die Claude jedes Mal komplett neu schreibt, sondern **Einträge in einer gemeinsamen Tabelle**. Jeder Eintrag hat eine *Art*, einen *Status* und eine Folge von **Fassungen**: Jede Änderung legt eine neue Fassung an, die neueste gilt, ältere werden nie überschrieben. Ab der zweiten Fassung trägt jede ein Pflicht-*Warum*. Das Änderungslog wird daraus abgefragt, niemand schreibt es mehr von Hand.

## Warum

Die Analyse der zehn Bücher in #71 hat gezeigt, dass das Ganz-Objekt-Schreiben genau dort versagt, wo das Buch am meisten gebraucht wird. Beim Neuaufsetzen von Grundlagen fielen Regeln und Kriterien ohne jede Markierung weg. Dieselbe Regel stand in vier Fassungen in verschiedenen Wochen. Die Grundlagen der aktivsten Bücher hinkten den Wochen 4 bis 12 Wochen hinterher, weil ein Nachziehen hieß, das ganze Dokument neu zu schreiben. Einzelne Einträge lassen sich pflegen, ohne den Rest anzufassen, und eine Fassung mit *Warum* zeigt, ob ein Wegfall gewollt war.

## Was zum Modell gehört

- **Eine Tabelle für Grundlagen und Wochen.** Ein Eintrag gehört über `woche` zu einer Woche oder, ohne `woche`, zu den Grundlagen. Dieselben Arten (offener Punkt, Entscheidung, Beobachtung) gibt es an beiden Orten. Was über Wochen mitgenommen wird, bleibt *ein* Eintrag statt einer Kopie je Woche.
- **Fester Kern, freie Abschnitte.** Eine kleine feste Menge von Kern-Arten, die Verfahren und Web gezielt ansprechen. Alles andere ist ein freier Abschnitt mit einem Titel von Claude. Welche Arten zum Kern gehören, steht im Glossar und lässt sich ohne neues ADR erweitern.
- **Vier Status:** vorgeschlagen · aktiv · erledigt · verworfen. Claude prüft nur aktive Regeln von sich aus.
- **Geltung über den Block.** Ein Eintrag gilt dauerhaft oder für einen Block. Ein Enddatum pflegt in der Praxis niemand, einen Blockwechsel bemerkt man.
- Die **Sperrliste** ist kein Dokument, sondern ein Merkmal an höchstens zehn verworfenen Einträgen.

## Considered Options

- **Markdown mit festen Abschnitten** behalten und nur die Vorlage schärfen: verworfen, weil das Verlustproblem beim Ganz-Objekt-Schreiben bleibt. Die kleinen Bücher folgen der Vorlage schon heute, die großen lösen sich von ihr.
- **Eine Tabelle je Art:** verworfen. Das bedeutet viele Tools und eine Migration für jede neue Art, und das Hochstufen von der Woche in die Grundlagen wäre ein Umzug zwischen Tabellen statt einer Feldänderung.
- **Ein JSON-Dokument je Athlet:** verworfen, weil es wieder als Ganzes geschrieben wird.
- **Status *ersetzt* mit Verweis `ersetzt_durch`:** verworfen. Eine geänderte Regel ist eine neue Fassung desselben Eintrags. Den Verweis bräuchte man nur beim einmaligen Zusammenführen von Varianten, und dafür reicht *verworfen* mit dem *Warum* „zusammengeführt in …“.
- **Eigene Strukturen für Zahlenstände** (Messwert-Tabelle) **und Parameterfelder für Regeln:** verworfen. Den Verlauf eines Form-Snapshots liefern die Fassungen, Rohwerte liegen in Garmin. Die Regel-Varianten entstanden durch Kopien in Wochen, nicht durch fehlende Felder.
- **Feld `gilt_bis`:** verworfen zugunsten des Blocks (siehe oben).

## Consequences

- `set_training_profile` und `set_week` fallen weg. Geschrieben wird mit einem Tool, das eine **Liste** von Einträgen atomar speichert und bei bestehenden Einträgen nur die geänderten Felder annimmt. Ein Wochenabschluss mit einem Dutzend Einträgen ist so ein einziger Aufruf.
- Alle Lese-Tools liefern Einträge im selben Format: ein Markdown-Block je Eintrag, mit einer Kopfzeile in genau den Feldnamen des Schreib-Tools. Claude kann damit ändern, ohne IDs zu raten.
- Ohne `tools/list_changed` erschienen neue Tools womöglich erst nach Neueinrichtung des Connectors (historisch: Seit #89 geprüft, ein neuer Chat reicht, siehe [GLOSSARY-MAP.md](../../GLOSSARY-MAP.md)). Die Tool-Änderungen gehen deshalb in einem einzigen Release auf prod.
