#!/usr/bin/env bash
#
# Schutz vor ungewollten Schreibzugriffen auf Remote-D1-Datenbanken.
# Verlangt ein interaktives Terminal UND die Eingabe des Datenbanknamens.
# Nicht-interaktive Aufrufe (Agenten, Skripte, CI, Command-Substitution)
# brechen dadurch immer ab.
#
# Nutzung: bash scripts/confirm-remote-db.sh <datenbankname> "<was passiert>"

set -euo pipefail

DB_NAME="${1:?Datenbankname fehlt}"
ACTION="${2:-Schreibzugriff}"

if [ ! -t 0 ] || [ ! -t 1 ]; then
  echo "ABBRUCH: '$ACTION' auf $DB_NAME braucht ein interaktives Terminal." >&2
  echo "Bitte selbst im Terminal ausführen (nicht über einen Agenten oder ein Skript)." >&2
  exit 1
fi

echo "⚠️  $ACTION auf Remote-Datenbank: $DB_NAME"
read -r -p "Zum Bestätigen den Datenbanknamen eintippen: " ANSWER
if [ "$ANSWER" != "$DB_NAME" ]; then
  echo "ABBRUCH: Eingabe stimmt nicht mit '$DB_NAME' überein." >&2
  exit 1
fi
