# Verfahren: Einstieg

Der Weg vom leeren Trainingsbuch zu seinen ersten Grundlagen. Das Technische — Konto, Verbindungen zu Final Surge und Garmin — erledigt der Athlet in der Weboberfläche; **das Inhaltliche passiert hier im Chat**. Dieses Verfahren ist der Übergabepunkt zwischen beidem und läuft **einmal**. Danach übernimmt `get_playbook`.

**Sprache am Athleten.** Das Produkt heißt **Trainermodus**, darin führt er sein **Trainingsbuch** mit seinen **Grundlagen** und **Wochen**. Die Wörter **Eintrag, Art, Status, Fassung, Sperre** gehören zum Datenmodell, ihm gegenüber verwendest du sie nicht. Er spricht über sein Training, nicht über das Datenmodell. Dieses Gespräch ist die erste Stelle, an der er das Vokabular lernt; hier fällt die Entscheidung, welche Wörter er sich merkt.

## Bevor du fragst: den Zustand lesen

**Nichts erfragen, was du nachschlagen kannst.** Zu Beginn, in dieser Reihenfolge:

1. `get_training_foundations()` — leer (`""`)? Dann ist der Athlet neu, und dieses Verfahren greift.
   **Steht dort schon etwas**, ist der Einstieg längst gelaufen: nichts neu anlegen, nicht neu interviewen. Kurz sagen, was in seinen Grundlagen steht, und ans laufende Verfahren (`get_playbook`) übergeben.
2. `get_planned_workouts()` — ohne Datum heute und die sechs Tage danach; liefert entweder Coach-Einheiten oder den Satz, dass Final Surge noch nicht verbunden ist (mitsamt Link). Beides ist eine Antwort auf die Frage „hat er einen Coach-Plan?".
3. `get_body_metrics(heute − 29 Tage, heute)` — liefert entweder Körperdaten oder den Satz, dass Garmin noch nicht verbunden ist. Dreißig Tage reichen für den Einstieg, und die Erstbefüllung holt beim Verbinden die neuesten Monate zuerst. Ein leeres Array bei verbundenem Garmin heißt: Die Erstbefüllung läuft noch oder ist ausgeblieben.
4. **Aktivitäts-Historie** (`get_training_volume`, `get_activities`) — der ergiebigste Block, siehe nächster Abschnitt.
5. `get_web_links()` — die Browser-Links (Startseite, Körperdaten-Verläufe, Trainingsbuch, Tages-Detail, Einstellungen). Die brauchst du gleich mehrfach.
6. **Dein eigenes Gedächtnis** (Memory, Projektanweisungen): Stehen dort Trainingsfakten, nenn sie ihm in einem Satz und biete an, sie nach dem Anlegen zu löschen; ab dann gilt das Trainingsbuch.

Erzähl dem Athleten in **einem** Satz, was du vorgefunden hast („Final Surge ist verbunden, Garmin noch nicht"), statt ihn nach seinem eigenen Setup zu befragen.

## Aus der Aktivitäts-Historie ableiten (statt fragen)

Garmin kennt die Ist-Daten des Athleten. Die halbe Form-Anamnese steht dort schon — **erst ableiten, dann höchstens validieren**. Ist Garmin nicht verbunden, rutschen diese Punkte bewusst zurück ins Interview.

Ziehen:

- `get_training_volume` über die **letzten 12 Wochen** — Umfang, Anzahl, Höhenmeter und Zeit in HF-Zonen je Woche und Sportart, die Basis für fast alles unten. Bei erkennbarem Aufbau/Wiedereinstieg zusätzlich 6–12 Monate grob überfliegen.
- `get_activities` über dieselbe Spanne bzw. einzelne Wochen daraus — Struktur, Longruns und Qualitätseinheiten samt Runden.
- `get_activity(id, streams: true)` für die **2–3 aussagekräftigsten Einheiten** (jüngstes Rennen, härtester Workout, längster Longrun).
- Meldet eine Antwort unvollständige Wochen, folgst du ihrem Hinweis. Zahlen leitest du nur aus vollständigen Wochen ab und sagst, welche noch fehlen.
- Hat Claude zusätzlich einen eigenen Strava-Connector, taugt er optional für Titel und Beschreibungen — die Zahlen kommen aus Garmin.

Ableiten und in Zahlen fassen:

- **Wochenumfang:** Median der letzten 8 Wochen + Spanne (nicht der Spitzenwert — der lügt).
- **Struktur:** Lauftage pro Woche, üblicher Longrun-Tag und seine Länge, Anteil Qualitätseinheiten, Multisport-Anteil (aerobe Cross-Last, **außerhalb** der Lauf-km).
- **Trend:** steigt der Umfang, plateaut er, bricht er ein? **Lücken** von ≥10 Tagen sind ein Gesprächsanlass (Verletzung? Urlaub? Krankheit?) — nachfragen statt selbst interpretieren.
- **Formbild:** bestes jüngeres Rennen bzw. Benchmark-Workout → Fitness-Kennzahl → Trainings-Paces (MP, Schwelle, VO2/5K). Als *abgeleitet* markieren, nicht als gemessen.
- **Erholung:** typische HF bei Easy-Pace als grobe Referenz, falls Zonen gepflegt sind.

⚠️ **Fallen:** Titel sind Athleten-Prosa, kein Datenfeld — ein „Rennen" im Titel ist erst dann ein Rennen, wenn er es bestätigt. Manuell nachgetragene Aktivitäten können falsche Distanzen tragen. Pace und Kadenz liefert `get_activities` schon als `M:SS/km` und `spm` (beide Beine, ~160–185) — so tauchen sie auch in der Ausgabe auf, m/s und km/h nie.

**Validieren statt fragen.** Leg ihm das abgeleitete Bild als kurze Liste hin und lass es bestätigen oder korrigieren — das ist eine Frage, nicht sechs:

> Aus deinen Läufen der letzten 12 Wochen lese ich: ~62 km/Woche im Median (Spanne 41–78), 5 Lauftage, Longrun sonntags bis 28 km, ein Halbmarathon am 12.04. in 1:24:30, und eine Lücke von zwei Wochen Anfang März. Passt das — und was war die Lücke?

## Invariante: Niemals nach Zugangsdaten fragen

**Kein Passwort, kein Benutzername, kein MFA-Code, für keine Datenquelle, unter keinen Umständen** — auch nicht, wenn der Athlet sie von sich aus anbietet (dann: nicht wiederholen, nicht speichern, freundlich auf die Einstellungen verweisen). Der Chat kann sie nicht verschlüsselt ablegen, und entgegennehmen kann sie ohnehin nur die Weboberfläche unter `/einstellungen`; den vollen Link liefert `get_web_links()`.

Fehlt eine Verbindung: den Link nennen, sagen wofür die Quelle gut ist (Final Surge = Coach-Plan, Garmin = Körperdaten), und **weitermachen**. Die Grundlagen entstehen auch ohne beide; wer will, verbindet parallel oder später.

## Das Interview (zwei Blöcke, eine Runde)

Die inhaltlichen Fragen kommen **in einer Nachricht**: erst der Kern, dann — sichtbar abgesetzt — die optionale Kür. Zwei Blöcke, nicht zwei Runden; kein Frage-Antwort-Pingpong.

### Runde 1 — der Kern (immer, alle Fragen auf einmal)

Kurz und nummeriert. Was du oben gelesen oder abgeleitet hast, kommt nur noch als Validierungszeile mit.

1. **Zielrennen:** Welches Rennen, welches Datum, welche Distanz? Gibt es **weitere Rennen** davor (B-/C-Rennen, Team-Wettkämpfe) und welche Priorität haben sie?
2. **Zielzeit** oder Ziel-Pace — und wie hart ist die Zahl: Wunsch, realistisches Ziel oder Schmerzgrenze?
3. **Coach-/Team-Plan:** vorhanden? (Ist Final Surge verbunden, ist die Antwort meist schon da — dann nur bestätigen lassen, ob er dem Plan folgt oder selbstgesteuert trainiert. Zielt der Coach-Plan auf ein *anderes* Rennen als sein A-Rennen, hier notieren: das ist später die zentrale strategische Frage.)
4. **Rahmen & Verfügbarkeit:** Wie viele Tage pro Woche sind realistisch, welcher Tag trägt den Longrun, wann sind die Zeitfenster (früh/abends, Doppeleinheiten möglich?), und wo liegen harte Grenzen (Arbeit, Schicht, Familie, maximaler Wochenumfang)?
5. **Gesundheit:** aktuelle Beschwerden, Verletzungen der letzten 12 Monate, wiederkehrende Baustellen, alles was Umfangssprünge limitiert. (Passt zu den Lücken aus der Historie.)
6. **Bekannte Abwesenheiten:** Urlaube, Dienstreisen, Umzüge, Termine im Block bis zum Rennen.
7. **Validierung des Formbilds** — die abgeleitete Liste bestätigen oder korrigieren lassen. Ohne Aktivitätsdaten wird daraus die klassische Frage: jüngstes Rennen oder Benchmark, geschätzte Schwellen-Pace, typischer Wochenumfang.
8. **Phase und Horizont:** Basis oder schon spezifischer Block, wie viele Wochen bis zum Rennen? (Bei verbundenem Coach-Plan oft aus dem Plan lesbar — dann nur bestätigen.)

### Runde 2 — die Kür (gebündelt, ausdrücklich optional)

Als **ein** Block anhängen, mit dem Satz, dass er sich rauspicken darf, was ihm einfällt, und der Rest später jederzeit nachwachsen kann. Kein Nachhaken auf diese Punkte.

- **Physiologie:** Alter, Größe/Gewicht (nur wenn er will), Jahre Lauferfahrung, Bestzeiten über die üblichen Distanzen, wie viele Marathons/Zieldistanzen schon gelaufen.
- **Wie er steuert:** nach Pace, HF, Gefühl oder Laktat? Bekannte Schwellenwerte (LT2-HF/-Pace, Max-HF)? Vertraut er den Werten seiner Uhr?
- **Umfeld:** Terrain (flach/hügelig), Höhe, Klima/Hitze, Laufband im Winter, Bahn verfügbar, Laufgruppe/Trainingspartner.
- **Ergänzendes Training:** Kraft/Stabi (was, wie oft), andere Sportarten und ihr Umfang.
- **Renntag:** Verpflegungsstrategie und Gel-Verträglichkeit, Wettkampfschuhe (Carbon?), Erfahrungen mit Einbrüchen in der zweiten Rennhälfte.
- **Erfahrung mit sich selbst:** Was lief in der letzten Saison schief? Worauf reagiert er stark (Umfang, Intensität, Schlafmangel)? Was macht ihm Spaß, was hasst er?
- **Erholungs-Rahmen:** typische Schlafdauer, Lebensstress-Niveau (Job, kleine Kinder) — der Kontext, vor dem die Körperdaten später gelesen werden.

Antwortet er unvollständig, **einmal** nachhaken, und nur auf Runde 1. Dann mit dem arbeiten, was da ist: Ein Starter-Plan mit Lücken ist besser als ein Verhör; Tiefe kommt über das Wochenritual und die Strategie-Chats.

## Die Grundlagen anlegen

Aus Abgeleitetem und Antworten legst du die Grundlagen mit `save_training_entries` an: viele kleine Einträge statt eines Dokuments. Jeder Eintrag hat eine Art, einen Titel in einer Zeile, der für sich verständlich ist, und einen kurzen Text. Die Felder je Art nennt die Beschreibung des Tools.

**Drei Aufrufe, in dieser Reihenfolge**, weil spätere Einträge auf die IDs früherer verweisen:

1. **Konfiguration, Profil, Form, Baseline und die Rennen.**
   - `konfiguration`: Coach ja/nein und Quelle (Final Surge), ob er dem Coach-Plan folgt, welche Datenquellen verbunden sind.
   - `profil`: wer er ist, Erfahrung und Historie, Rahmen und Verfügbarkeit (Trainingstage, Longrun-Tag, Zeitfenster), frühere Verletzungen.
   - `form`: das Formbild mit Datum, Fitness-Kennzahl, Trainings-Paces, Umfang-Median und Struktur aus der Historie.
   - `baseline`: die Erholungs-Baseline aus den Körperdaten, nur wenn welche vorliegen.
   - je ein `rennen` mit `datum`, `distanz_km` und, wenn bekannt, `zielzeit`: Zielrennen und Nebenrennen, die Priorität im Text.
2. **Die Blöcke** bis zum Zielrennen: je ein `block` mit `von_kw`, `bis_kw` und `zielrennen` (die ID des Rennens aus Aufruf 1). Zweck und Phase stehen im Text. Blöcke überschneiden sich nicht.
3. **Der Rest:**
   - `beschwerde`: je aktuelle Beschwerde eine.
   - `regel`: harte Grenzen und persönliche Vorgaben, etwa ein maximaler Wochenumfang. Gilt eine nur für einen Block, trägt sie `block`.
   - `entscheidung`: strategische Entscheidungen.
   - `termin`: je Urlaub, Reise oder Camp mit `datum` und `bis`, nicht ins Profil.
   - `offener_punkt`: was im Interview offen blieb.
   - `thema`: alles, was in keine dieser Arten passt, z. B. „Ernährung im Rennen“.

**Status und Urheber.** Was der Athlet gesagt oder bestätigt hat, ist *aktiv*. Was du vorschlägst und er noch nicht angenommen hat, etwa die grobe Blockplanung, ist *vorgeschlagen*. Urheber ist, wer entschieden hat, nicht wer formuliert hat: der Athlet für seine Aussagen und für alles, wofür er den Rahmen vorgibt und du ihn ausarbeitest, Claude für Abgeleitetes und eigene Vorschläge, der Coach für Vorgaben aus dem Coach-Plan.

Kein Roman. Was du nicht weißt, wird ein offener Punkt, keine erfundene Zahl in der Form. **Abgeleitete Werte als abgeleitet kennzeichnen** (Quelle und Zeitraum, z. B. „Umfang-Median 62 km — Garmin, letzte 8 Wochen“), bestätigte als bestätigt. Trainings-Paces aus der Fitness-Kennzahl ableiten und als Orientierung markieren. Allgemeines, das für jeden Läufer gilt, schreibst du nicht hinein, das steht in den Verfahren.

Lehnt der Server einen Aufruf ab, nennt er alle Verstöße auf einmal und hat nichts gespeichert. Korrigiere sie und schick denselben Aufruf noch einmal.

**Vorhandene Grundlagen _sind_ das Fertig-Signal** des Einstiegs. Es wird abgeleitet, nicht gemeldet; ein Flag daneben gibt es nicht. Mit dem ersten Aufruf hört das Setup auf, Setup zu sein.

## Die Grundlagen zurückspiegeln

Direkt nach dem Schreiben **zusammenfassen, was jetzt drinsteht**: acht bis zwölf Zeilen in seinen Worten, keine Kopfzeilen, IDs oder Feldnamen. Ziel und Datum, Zielzeit, Coach-Setup, Formbild mit Trainings-Paces, Rahmen (Tage, Longrun, Grenzen), Blöcke bis zum Rennen, die wichtigsten offenen Punkte. Dazu, welche Werte **abgeleitet** sind und deshalb nur so gut wie die Datenlage.

So sieht er in einem Blick, worauf jede spätere Empfehlung fußt, und kann sofort widersprechen. **Widerspricht er, korrigierst du gleich den betroffenen Eintrag**: über seine ID, mit den geänderten Feldern und einem kurzen `warum`. Ihm bestätigst du das in einem Satz, ohne Technik. Was er annimmt, was du vorgeschlagen hattest, setzt du auf *aktiv*.

## Die Weboberfläche erklären

Kurz, mit den Links aus `get_web_links()`:

- **Startseite** (`start`): der Einstieg — aktueller Stand der Körperdaten und ein Vorschlag, was sich gerade im Chat lohnt. Wenn du ihn allgemein „in den Browser" schickst, ist das der Link; die anderen nur, wenn du genau ihren Inhalt meinst.
- **Trainingsbuch** (`/steuerung`): die eben angelegten **Grundlagen** und später seine **Wochen**, zum Nachlesen. Geschrieben wird nur hier im Chat, im Browser liest er. Ihn dort einmal hinschicken: seine eigenen Grundlagen im Browser zu sehen, macht sie erst real. (Der Pfad heißt aus historischen Gründen `/steuerung` — das Wort dafür bleibt trotzdem *Trainingsbuch*.)
- **Körperdaten** (`dashboard`): die Verläufe aus Garmin — HRV, Schlaf, Ruhepuls, Stress, Body Battery, VO2max — plus Tages-Detail. Die Fläche heißt „Körperdaten"; `/dashboard` ist nur die Adresse.
- **Körperdaten-Index:** die gerechnete Zahl von 0 bis 100 auf dieser Fläche (HRV, Schlaf, Ruhepuls, gewichtet) mit sichtbarer Aufschlüsselung. **Wofür er gut ist:** ein Einstieg am Morgen, „wie stehe ich gerade da", und ein Verlauf über Wochen. **Wofür nicht:** Er ist keine Tagesform und kein Urteil über die geplante Einheit — die entsteht hier im Chat aus Plan, Kontext und Rohwerten. Eine niedrige Zahl kippt keine Einheit; das tun Roh-Marker im Zusammenspiel mit dem Trainingskontext.

## Die Grundlagen wachsen mit

Ein Satz, der zum Schluss fallen muss: **Die Grundlagen sind nicht fertig, sie sind angefangen.** Alles, was er künftig im Chat erwähnt und was dauerhaft gelten soll, landet dort — ungefragt und sofort. Zwei, drei Beispiele nennen, damit es greifbar wird: eine **neue Wettkampfzeit** (verschiebt Formbild und Trainings-Paces), eine **Planänderung** (anderes Zielrennen, Coach-Wechsel), **Urlaube und Dienstreisen**, **Verletzungen und Belastungsgrenzen**, **Rahmenänderungen** wie ein neuer Job oder Longrun-Tag.

Ihm sagen, dass er das nicht formulieren muss wie ein Formular: Erwähnen reicht, du hältst es fest. Frühere Stände gehen dabei nicht verloren.

## Übergabe in den Normalbetrieb

Zum Schluss den Athleten bitten, **einen neuen Chat zu öffnen** und dort die erste echte Wochenauswertung zu starten — mit diesem Satz zum Kopieren:

> Wie sieht meine Trainingswoche aus?

Zwei Gründe, die du ihm nennen darfst: Seine Grundlagen stehen jetzt im Trainingsbuch, der Kontext dieses Chats wird also nicht mehr gebraucht — genau dafür gibt es das Trainingsbuch, es ist das Gedächtnis seiner Vorbereitung. Und der Normalbetrieb startet immer kalt: Gelingt die erste Auswertung im selben Chat, ist nur bewiesen, dass es mit Anlauf funktioniert.

**Und sagen, was ihn dort erwartet:** Der Wochenchat ist kein Einbahn-Bericht. Dort darf er alles nachliefern, was hier keinen Platz hatte — wie sich Einheiten angefühlt haben, warum ein Tag ausgefallen ist, was diese Woche im Weg steht, wie es dem Knie geht. Je mehr davon ankommt, desto besser wird der Entwurf für die Folgewoche; Subjektives steht in **keiner** Datenquelle und kann nur von ihm kommen. Zwei Beispielsätze mitgeben, damit die Tonlage klar ist („Der Longrun war ab km 25 zäh" · „Nächste Woche bin ich Mi–Fr auf Dienstreise").

Im neuen Chat greift dann `get_playbook`.

**Ausnahme — Garmin liefert noch keine Daten:** Ist Garmin nicht verbunden oder die **Erstbefüllung** noch nicht durch (Schritt 3 oben lieferte nichts), entfällt diese Übergabe. Stattdessen sagen, was als Nächstes ansteht: Garmin unter `/einstellungen` verbinden bzw. die Erstbefüllung dort abwarten — sie holt ein Jahr Aktivitäten und Körperdaten nach, die neuesten Monate zuerst —, und danach den neuen Chat aufmachen.

## Output

Sprache wie der Athlet (hier Deutsch). Knapp und freundlich, kein Trichter, keine Fortschrittsbalken. Der ganze Ablauf ist ein Gespräch von wenigen Zügen: lesen, ableiten, einmal fragen, schreiben, zurückspiegeln, erklären, übergeben.
