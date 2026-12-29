/**
 * Reduziert einen rohen Final-Surge-WorkoutList-Eintrag auf die reine Plan-Seite.
 * Setzt ADR-0001 um: alle Ist-/Messdaten werden verworfen.
 */

export interface RawActivity {
  activity_type_name?: string | null;
  activity_sub_type_name?: string | null;
}

export interface RawWorkout {
  workout_date?: string | null;
  name?: string | null;
  description?: string | null;
  is_race?: boolean;
  Activities?: RawActivity[] | null;
  /** Vom Coach zugewiesen: eine Plan-Einheit, auch wenn Final Surge den Lauf schon angehängt hat. */
  coach_assigned?: boolean | null;
  /** Woher ein hochgeladenes Ist stammt (`Garmin Connect Sync: … -- Garmin Forerunner 970`). */
  external_data_source?: string | null;
}

export interface PlannedWorkout {
  date: string;
  name: string;
  description: string;
  sport: string;
  focus: string | null;
  rest_day: boolean;
  is_race: boolean;
}

export function formatWorkout(raw: RawWorkout): PlannedWorkout {
  const first = raw.Activities?.[0];
  const sport = first?.activity_type_name ?? "";
  const focus = first?.activity_sub_type_name ?? null;

  return {
    date: (raw.workout_date ?? "").slice(0, 10),
    name: raw.name ?? "",
    description: raw.description ?? "",
    sport,
    focus,
    rest_day: sport === "Ruhetag",
    is_race: (raw.is_race ?? false) || focus === "Termin" || focus === "Test-Race",
  };
}

/**
 * Ein Eintrag, den Final Surge aus der Uhr übernommen hat, ohne dass ihm eine Coach-Vorgabe
 * gegenübersteht: Er kommt von außen (`external_data_source`) und ist keinem Plan
 * zugewiesen (`coach_assigned`). Das ist ein Ist, kein Plan (Issue #110, Nachtrag in ADR-0001).
 *
 * Eine Coach-Einheit, die Final Surge mit dem gelaufenen Ist zusammengeführt hat, trägt
 * ebenfalls eine `external_data_source`, ist aber `coach_assigned` und behält Name und
 * Beschreibung der Vorgabe; sie bleibt.
 */
export function istUebernommenesIst(raw: RawWorkout): boolean {
  return !raw.coach_assigned && !!raw.external_data_source;
}

/** Die WorkoutList als Coach-Plan: übernommene Ist-Einträge fallen weg, der Rest auf die Plan-Seite reduziert. */
export function coachPlanAus(raw: RawWorkout[]): PlannedWorkout[] {
  return raw.filter((w) => !istUebernommenesIst(w)).map(formatWorkout);
}
