# Ein laufendes Verfahren statt Woche und Saison

Status: accepted (Abnahme #99) — ändert [ADR-0008](./0008-verfahren-ueber-den-connector-statt-installierter-skills.md) und [ADR-0012](./0012-verfahrensantwort-traegt-die-grundlagen-des-athleten.md) in einem Punkt: Statt `get_playbook_week` und `get_playbook_season` gibt es nur noch `get_playbook`. Der Einstieg (`get_playbook_onboarding`) bleibt ein eigenes Tool.

Wochensteuerung, Makroperiodisierung und die Buchregeln (`trainingsbuch.md`) sind ein Text: `shared/steuerung/verfahren/training.md`. Die Antwort trägt wie bisher den Garmin-Vorspann und die Grundlagen des Athleten.

## Warum

- **Die Trennung stammt aus der Zeit der Skills.** Zwei Skills brauchten zwei Auslöser. Seit ADR-0012 hängen an beiden Verfahren dieselben Grundlagen und seit #95 dieselben Buchregeln. Was sich wirklich unterschied, war gut ein Drittel des Saisontexts.
- **Größe.** In der Abnahme lag die Wochenantwort mit rund 30.000 Zeichen Verfahren plus etwa 12.000 Zeichen Grundlagen über der Grenze von 40.000. Ein Chat, der von der Woche ins große Bild wechselt, rief beide auf und bekam Grundlagen und Buchregeln doppelt. Der zusammengeführte Text hat rund 13.500 Zeichen.
- **Wahl und Zuständigkeit.** Claude musste zwischen zwei Tools wählen, und beide Texte erklärten, was dem jeweils anderen „gehört“. Mit einem Tool fällt beides weg.

## Considered Options

- **Beide behalten, nur kürzen.** Spart weniger, und die doppelten Grundlagen bei gemischten Gesprächen bleiben.
- **Saisonteil nachladen, etwa per Abschnitt-Parameter.** Ein zweiter Aufruf, den Claude vergessen kann. Die Saisonteile kosten im zusammengeführten Text etwa 3.000 Zeichen, das lohnt keinen eigenen Weg.

## Folgen

- Die Werkzeugliste ändert sich. Das geht im selben prod-Release wie #97, in dem sich die Liste ohnehin ändert. Ein neuer Chat sieht den neuen Namen ohne Neueinrichtung (#89).
- Was nur einem Athleten nützt (Doppelschwelle als Begriff, der Hang, Easy-Läufe zu überziehen) und die Einzelheiten zu Training Readiness sind aus dem Verfahren entfallen. Ersteres gehört in die Grundlagen, Letzteres steht nur noch an älteren Tagen in den Daten.
