---
name: etappen
description: Große Spec in Etappen planen und von Subagenten nacheinander umsetzen lassen. Aufruf mit der Spec, z. B. /etappen #407.
disable-model-invocation: true
---

# Etappen

Eine **Etappe** ist ein Bündel von Tickets, das ein **Etappenleiter** (Subagent mit frischem Kontext) nacheinander umsetzen lässt. Du bist die **Leitstelle**: Du planst, startest die Etappenleiter, prüfst die Übergänge und sprichst mit dem User. Umsetzen lässt du andere.

Lies die Spec samt Kommentaren und ihre Tickets über den Issue-Tracker des Projekts (`docs/agents/issue-tracker.md`, falls vorhanden). Dann:

- Die Spec hat keine Tickets → bitte den User, zuerst `/mattpocock-skills:to-tickets` auszuführen, und beende dich.
- Die Spec hat keinen Abschnitt `## Etappen` → **Planen**.
- Der Abschnitt ist da → **Fahren**.

## Planen

Der beste Zeitpunkt ist das Ende der Planungs-Session, direkt nach den Tickets: Dort ist noch bekannt, was heikel ist und was im Browser geprüft gehört.

1. **Schneiden.** Verteile alle offenen Tickets auf Etappen:
   - Die Blocker-Reihenfolge bleibt gewahrt, Grundlagen und Riskantes kommen zuerst.
   - Jede Etappe endet mit einem Stand, der grün ist und den man ansehen kann.
   - Richtwert sind 3 bis 6 Tickets, bei schweren eher 3. Passt alles in eine Etappe, bleibt es bei einer.
2. **Abschnitt entwerfen** nach der Vorlage unten. Er enthält nur, was nicht schon in Spec, Tickets oder `CLAUDE.md` steht.
3. **Freigeben lassen.** Zeig dem User den Entwurf und stell alle offenen Fragen auf einmal. Frag ausdrücklich nach dem Abschluss (PR offen lassen oder mergen, wohin) und danach, ob er zwischen zwei Etappen selbst etwas ansehen will.
4. **Eintragen.** Lies den Text der Spec frisch und häng den freigegebenen Abschnitt unten an, der Rest bleibt Zeichen für Zeichen gleich. Commit und Push der Planungsdateien, auf die Tickets verweisen, gehören dazu, sofern der User zustimmt: Die Etappenleiter lesen sie aus dem Checkout.

Fertig, wenn jedes offene Ticket in genau einer Etappe steht und der Abschnitt in der Spec nachlesbar ist. Empfiehl dann, `/etappen <Spec>` in einer frischen Session aufzurufen.

### Vorlage

```markdown
## Etappen

**Branch:** feat/<name>, von <Basis>
**Abschluss:** <PR nach X, offen lassen | PR nach X und mergen, wenn alles grün ist>
**Quellen:** <Übergabe, Design-Doku, Bilder; was bei Widerspruch gilt>
**Sammelstelle:** <Ticket, an dem Hinweise für spätere Tickets als Kommentar landen>
**Grenzen:** <nur was über CLAUDE.md hinausgeht, z. B. echte APIs, die nie abgefragt werden>
**Gesamtprüfung am Ende:** <Risiken über den ganzen Branch, z. B. Rechte je Rolle>

### Etappe 1: <Ergebnis in wenigen Worten>
| Ticket | Aufwand | Im Browser prüfen |
|---|---|---|
| #n <Titel> | high | <höchstens drei Abläufe, oder „nein“> |

**Bilder am Ende:** <Seiten, die mit der Vorlage verglichen werden, oder „keine“>
**Halt danach:** <nein | was der User ansehen will>
```

Aufwand: `high` für Logik, Daten, Rechte und neue Oberflächen, `medium` für klar umrissene Arbeit.

## Fahren

Der Stand steht im Tracker: Geschlossene Tickets sind fertig. So setzt derselbe Aufruf auch eine abgebrochene Umsetzung fort, bei der ersten Etappe mit offenen Tickets.

Der Aufruf ist die Freigabe für den Plan in der Spec, einschließlich Commits, Pushes, Schließen der Tickets und des eingetragenen Abschlusses. Nenne in wenigen Zeilen Etappen, Branch und Abschluss und fang an.

Für jede Etappe nacheinander:

1. **Abfahrtskontrolle**, selbst im Repo nachgesehen:
   - Die Tickets der vorigen Etappen sind geschlossen.
   - Der Branch ist gleichauf mit origin. Vor Etappe 1 stattdessen: Die Basis ist aktuell und enthält die Planungsdateien.
   - Es gibt keine Änderungen an versionierten Dateien. Fremde unversionierte Dateien bleiben liegen, du nennst sie dem Etappenleiter und dem User.
   - Der Plan passt noch: Die Tickets sind seit dem Eintragen nicht umgebaut worden.
2. **Etappenleiter starten:** ein Subagent, `general-purpose`, Opus, im Hintergrund. Sein Auftrag besteht aus Verweisen:
   - „Du leitest Etappe N von M der Spec <Verweis>. Lies zuerst `<absoluter Pfad dieses Skills>/ETAPPENLEITER.md` und folge ihr.“
   - Repo-Pfad, Start-Commit, Scratchpad-Pfad und Pfad des Browser-Harness, falls es eins gibt
   - Entscheidungen des Users, die noch nicht im Tracker stehen
   - fremde Dateien im Checkout
   - ob es die letzte Etappe ist
3. **Bericht prüfen** gegen Repo und Tracker: Commits, geschlossene Tickets, Push, Migrationen. Gilt etwas nur laut Bericht, sag das dazu.
4. **User informieren**, kurz: was fertig ist, Abweichungen von der Spec, was nicht geprüft wurde, dazu Fragen mit deiner Empfehlung. Handy-Prüfpunkte sammelst du bis zum Ende.
5. **Weiter** mit der nächsten Etappe, ohne auf Antwort zu warten. Warte nur, wenn ein Halt eingetragen ist, die Abfahrtskontrolle scheitert oder eine offene Frage die nächste Etappe betrifft.

Entscheidet der User unterwegs etwas, geht es per `SendMessage` an den laufenden Etappenleiter, sonst in den Auftrag des nächsten. Wurde ein Agent vom User gestoppt, melde den Stand und warte auf ihn.

Fertig, wenn alle Tickets geschlossen sind, der eingetragene Abschluss erledigt oder begründet offen ist und der User eine gesammelte Checkliste über alle Etappen hat.
