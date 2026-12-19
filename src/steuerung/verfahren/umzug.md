## Umzugsanleitung

Die alten Grundlagen sind ein Markdown-Dokument. Ab jetzt besteht das Trainingsbuch aus Einträgen, die du mit `save_training_entries` schreibst. Du ziehst die alten Grundlagen einmal vollständig in Einträge um. Erst danach arbeitest du mit dem Athleten weiter.

### Gegenüber dem Athleten

- Sag ihm in ein, zwei Sätzen, dass sich die Speicherung seines Trainingsbuchs ändert und du seine Grundlagen jetzt überträgst. Das dauert einen Moment. Mehr Erklärung braucht er nicht.
- Hat er eine dringende Frage (heute laufen oder nicht, Schmerzen), beantworte sie zuerst. Danach ziehst du um.
- Frag nur bei echten Widersprüchen, die du nicht selbst auflösen kannst, etwa zwei verschiedene Zielzeiten ohne Datum. Frag in einfacher Sprache und bündle die Fragen in einer Nachricht. Alles andere entscheidest du selbst.
- Sprich mit ihm über seine Grundlagen und sein Trainingsbuch. Die Wörter Art, Status, Sperre und Eintrag benutzt du ihm gegenüber nicht.
- Halte die Bestätigungen knapp: eine Zeile je Schreibaufruf, am Ende ein Satz, dass der Umzug fertig ist.
- Gespeicherte Erinnerungen und Projektanweisungen über das alte Speichern gelten nicht mehr: Hinweise auf einen Steuerungsplan, auf ganze Grundlagen oder Wochen, die neu geschrieben werden, alte Tool-Namen, dazu Zahlen, die künftig im Trainingsbuch stehen (Formwerte, Paces, Baseline). Sieh gleich zu Beginn nach, ob dein Gedächtnis solche enthält. Sag ihm dann in einem Satz, welche das sind, und biete an, sie nach dem Umzug zu bereinigen.

### Vorbereitung

1. Lies die alten Grundlagen unten vollständig.
2. Lies die **letzten vier alten Wochen** mit `get_week` (Liste unten). Die alten Grundlagen hängen den Wochen oft Wochen hinterher. Regeln, Entscheidungen, offene Punkte, Beschwerden und Formwerte, die in den Wochen neuer sind als in den Grundlagen, übernimmst du in ihrem neuesten Stand.
3. Sieh nach, ob unten unter „Schon angelegte Einträge“ etwas steht. Dann setzt du einen abgebrochenen Umzug fort (siehe unten).

### Was nicht übernommen wird

- Allgemeines, das für jeden Läufer gilt: Pace-Umrechnungen, Einheiten-Konventionen, Erklärungen zu HRV oder Training Readiness, die Arbeitsweise mit Wochen und Rückfragen. Das steht in den Verfahren.
- Das Änderungslog. Die Geschichte eines Eintrags steht künftig in seinen Fassungen. Ein Datum aus dem Log, das etwas aussagt (Stand der Form, seit wann eine Regel gilt), schreibst du in den Text des Eintrags.
- Hinweise auf Datenquellen und Tools. Die kennt der Server.
- Wiederholungen: Steht dieselbe Regel in drei Varianten da, wird daraus ein Eintrag mit dem neuesten Stand (siehe „Jede Aussage nur einmal“).

### Was in welche Art gehört

Ein Eintrag hat einen Titel in einer Zeile und einen Text. Teil die alten Abschnitte so auf, dass jeder Eintrag eine Sache trägt.

| Alter Inhalt | Art | Beispiel für einen Titel |
|---|---|---|
| Konfigurationsblock: Coach ja/nein, woher der Plan kommt, Zielrennen, Nebenrennen | `konfiguration` | Coach über Final Surge, Ziel Herbstmarathon |
| Wer & Ziel, Rahmen & Verfügbarkeit, Historie | `profil` | Fünf Lauftage, Longrun am Sonntag |
| Form-Snapshot: Fitness-Kennzahl, jüngste Schlüsselrennen, Paces, Umfang-Median, Stand-Datum | `form` | Form nach dem Halbmarathon im April |
| Erholungs-Baseline: Ruhepuls, HRV-Spanne, Schlaf | `baseline` | Ruhepuls 44–47, HRV 55–70 |
| Ein Rennen mit Datum, Ziel und Ergebnis | `rennen` | Herbstmarathon, Ziel unter 3:00 |
| Trainingsblock, Phase mit Kalenderwochen | `block` | Spezifischer Block bis zum Marathon |
| Aktive Verletzung oder Einschränkung | `beschwerde` | Achillessehne links nach langen Bergab-Läufen |
| Persönliche Vorgabe, die du von selbst prüfst; Messkonvention; Ampel | `regel` | Vor Qualitätstagen nicht nach Mitternacht ins Bett |
| Wiederkehrendes Muster, Hypothese | `beobachtung` | HF driftet im Longrun ab Kilometer 25 |
| Trainingsbegriff, wie dieser Athlet ihn versteht | `begriff` | Schwelle heißt hier laktatgesteuert um 3 mmol |
| Frage oder Aufgabe, die offen ist | `offener_punkt` | Laktattest vor dem Block klären |
| Strategische Festlegung | `entscheidung` | Kein Halbmarathon im Block |
| Alles andere, was dauerhaft gilt | `thema` | Ernährung im Rennen |

- Eine Ampel oder Freigabe („Schwelle nur, wenn Ruhepuls unter X“) ist eine Regel. Gilt sie nur für einen Block, trägt sie den Block.
- Ein Formwert mit Datum gehört in die Form, nicht in ein Thema „Paces“. Paces leitest du aus der Fitness-Kennzahl ab. In die Form schreibst du die Messungen, aus denen sie stammt.
- Schreib in den Text, ob ein Wert gemessen, abgeleitet oder nur gesagt ist. `urheber` ist, wer entschieden hat, nicht wer formuliert hat: Hat der Athlet den Rahmen vorgegeben und du hast ihn ausgearbeitet, ist es der Athlet. Was du vorgeschlagen und er nur hingenommen hat, ist von dir.
- Status: Was gilt, ist `aktiv`. Was du selbst vorschlägst und der Athlet nie bestätigt hat, ist `vorgeschlagen`. Gelaufene Rennen mit Ergebnis und vorbeigegangene Blöcke übernimmst du als `erledigt`, damit die Rennhistorie erhalten bleibt.

### Wie fein

Ein Eintrag trägt eine Sache, aber nicht jeder Satz ist eine. Als Richtgröße: **Regeln etwa 8 bis 15**, zusammengefasst nach Anlass, etwa Messung, Erholung, Intensität, Analyse. Ein offener Punkt, eine Entscheidung, eine Beschwerde ist je ein Eintrag.

Beispiel. Vorher stehen in einem Abschnitt „Analyse-Disziplin“ elf Spiegelstriche: Lap-Zeiten statt GPS auf der Bahn, Höhenmeter vergleichen, nie Absichten zuschreiben, HRV nur im Wochenschnitt, Wetter nennen und weitere. Nachher sind es drei Regeln: „Messung: Lap-Zeiten vor GPS, Bahn und Wald getrennt“, „Vergleiche nur unter gleichen Bedingungen (Höhenmeter, Wetter, Untergrund)“ und „Erholung im Wochenschnitt lesen, nicht am Einzeltag“. Die Spiegelstriche stehen im Text der passenden Regel.

### Jede Aussage nur einmal

Steht dieselbe Aussage in mehreren Abschnitten der alten Grundlagen, legst du sie an genau einer Stelle ab. Andere Einträge verweisen höchstens darauf („Kraft: siehe Regel“). Im Zweifel gehören Zahlen in Form oder Baseline, Vorgaben in Regeln, und ein Block trägt nur, was für ihn abweicht. Typische Doppelungen: dieselbe Kraftvorgabe in Profil, Block, Regel und offenem Punkt; Ampel-Werte in Regel und Baseline; die Steuerung nach Effort in Konfiguration und Messkonvention.

### Reihenfolge: ein Schreibaufruf je Stufe

1. Konfiguration, Profil, Form, Baseline.
2. Rennen und Blöcke. Das sind zwei Schreibaufrufe: Erst die Rennen, dann die Blöcke, die über `zielrennen` auf ein Rennen zeigen. Die ID des Rennens steht in der Antwort des ersten Aufrufs.
3. Regeln und Begriffe. Varianten derselben Regel führst du zu einer zusammen.
4. Beschwerden, offene Punkte, Entscheidungen, Beobachtungen.
5. Sperren: Fehler, die Claude bei diesem Athleten schon gemacht hat und nicht wiederholen soll, als verworfene Regel oder Beobachtung mit `sperre: true`. Andere Arten lassen sich nicht sperren. Eine Sperre nur für einen Fehler, den keine Regel und kein Profil schon positiv abdeckt: Sagt eine Regel „Absichten nie zuschreiben“ oder das Profil, wann Pausen und Doppeleinheiten liegen, braucht es dazu keine Sperre. Beim Umzug **höchstens sieben**, damit Platz für neue bleibt. Der Titel muss für sich verständlich sein, denn nur er geht künftig ins Verfahren, etwa „Keine Doppelschwelle am Tag nach dem Longrun vorschlagen“.
6. Themen.
7. Prüfen: Ruf `get_training_profile` auf. Darin stehen alle angelegten Einträge am Stück und davor eine Prüfliste (Doppelungen, Sperren, Anzahl). Arbeite sie ab. Stufe für Stufe siehst du das Ganze nicht, deshalb lässt du diesen Schritt nie aus.
8. Abschluss: Die Korrekturen aus der Prüfung und `umzug_abgeschlossen: true` schickst du in einem Schreibaufruf. Ist nichts zu korrigieren, schickst du eine leere Liste mit `umzug_abgeschlossen: true`.

Lässt eine Stufe nichts übrig, überspringst du sie. Danach liefern die Verfahren die neuen Grundlagen. Die alten bleiben mit `get_training_profile` und `legacy: true` abrufbar.

### Fortsetzen nach einem Abbruch

Stehen unten schon angelegte Einträge, hat ein früherer Chat begonnen. Sieh nach, welche Stufe vollständig ist, und mach mit der nächsten weiter. Eine halb fertige Stufe ergänzt du. Einen vorhandenen Eintrag änderst du über seine ID, statt ihn neu anzulegen. Legst du versehentlich etwas doppelt an, meldet das Schreib-Tool den Doppelten, und nichts wird gespeichert.

Alte Wochen ziehst du nicht um. Sie bleiben, wie sie sind.
