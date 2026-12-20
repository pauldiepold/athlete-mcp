# Eine typisierte Art-Registry ist die einzige Quelle der Prüfregeln des Trainingsbuchs

Status: accepted (Review der Spec #94) — ergänzt [ADR-0010](./0010-trainingsbuch-aus-eintraegen-mit-fassungen.md).

Was für eine Art gilt, steht an **einer** Stelle: in einer typisierten Registry unter `src/steuerung/arten.ts`. Dazu gehören ihre Pflichtfelder, erlaubten und verbotenen Felder, Obergrenzen, Status-Sonderfälle, ob sie gesperrt werden kann, ob und wie (ganz oder als Zeile, #112) sie in die Verfahrensantwort gehört, wo sie im Lieferformat steht, wie sie am Nutzer heißt und in wenigen Wörtern, was sie ist (für die Beschreibung des Schreib-Tools, #112). Jede Art und jede Prüfung trägt einen Kommentar, der sagt, warum sie gilt. Alles, was Arten kennen muss, liest aus der Registry und hält keine eigene Liste:

- die Prüfung im Schreib-Tool,
- das Eingabeschema des Schreib-Tools (Enum der Arten) und der Teil seiner Beschreibung, der Felder je Art nennt,
- Gruppierung und Reihenfolge im Lieferformat und im Anhang der Verfahren,
- die Weboberfläche (Gruppen, Bezeichnungen),
- die Hinweise unter *Zu klären*, soweit sie an einer Art hängen.

## Warum

Die Analyse in #71 hat gezeigt, wie Regeln verloren gehen, wenn sie an mehreren Stellen in mehreren Fassungen stehen. Die Prüfregeln des Trainingsbuchs wären sonst an mindestens vier Stellen verteilt: Schreibpfad, Tool-Schema, Lieferformat, Web. Eine neue Kern-Art (ADR-0010 erlaubt das ohne neues ADR) wäre dann ein Suchspiel. Mit der Registry ist sie ein Eintrag plus Tests.

## Wie die Prüfungen aussehen

- **Daten, keine Regel-Sprache.** Die Registry beschreibt Felder und Obergrenzen als einfache Werte. Was sich so nicht ausdrücken lässt, ist eine kleine, benannte Prüffunktion im selben Modul: Blöcke überschneiden sich nicht, ein Verweis zeigt auf einen Eintrag der richtigen Art, höchstens zehn Sperren, eine Meldung lässt sich nach der ersten Fassung nur noch verwerfen. Eine eigene DSL oder Regel-Engine gibt es nicht.
- **Jede Prüfung hat einen Namen**, z. B. `tag.datum-pflicht` oder `sperre.hoechstens-zehn`. Die Fehlermeldung an Claude nennt den Eintrag (Position in der Liste oder ID), das Feld, den Namen der Prüfung und in einem Satz, was zu tun ist. Ein Aufruf meldet **alle** Verstöße auf einmal.
- **Jede Prüfung hat genau einen Test** über den MCP-Server, benannt nach ihr. Ein Test liest sich aus Claudes Sicht („ein Tag ohne Datum wird abgelehnt“), nicht als Test der Registry.

## Considered Options

- **Prüfungen direkt im Schreibpfad** (verstreute Bedingungen): verworfen. Schneller gebaut, aber nach einem halben Jahr weiß niemand mehr, welche Regel warum gilt, und Tool-Schema, Lieferformat und Web halten eigene Listen.
- **Prüfregeln im Glossar ausschreiben:** verworfen. Das Glossar sagt, was eine Art *bedeutet*. Stünden dort auch die Prüfungen, gäbe es zwei Fassungen, die auseinanderlaufen. Das Glossar verweist stattdessen auf die Registry.
- **Eine allgemeine Regel-Engine:** verworfen. Für ein gutes Dutzend Arten wäre das mehr Mechanik als Inhalt.

## Consequences

- Die Registry entsteht in #89 mit Regel und Beobachtung. #90 und #91 ergänzen nur noch Einträge und Prüfungen.
- Wann Claude welche Art schreibt, bleibt Text im Verfahren. Die Registry sagt, was *erlaubt* ist, das Verfahren, was *richtig* ist.
