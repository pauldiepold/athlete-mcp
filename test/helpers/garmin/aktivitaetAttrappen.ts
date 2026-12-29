/**
 * Attrappen für die Tests rund um Aktivitäten: ein Archiv im Speicher (dieselbe
 * Schnittstelle, die D1 + R2 erfüllen) und Garmin aus der Sicht des Imports.
 */

import { vi } from "vitest";

import type { AktivitaetBlobs, AktivitaetQuelle, AktivitaetStore } from "~~/shared/garmin/aktivitaetImport";
import type { Verlaeufe } from "~~/shared/garmin/fitAktivitaet";
import type { Aktivitaet, RawAktivitaetSuche } from "~~/shared/garmin/formatAktivitaet";
import { synthetischesFitZip } from "./synthetischesFit";

/** Ein Archiv im Speicher — dieselbe Schnittstelle, die D1 + R2 erfüllen. */
export function speicherArchiv(): AktivitaetStore & {
  zeilen: Map<number, Aktivitaet>;
  blobs: Map<number, AktivitaetBlobs>;
  tage: Set<string>;
} {
  const zeilen = new Map<number, Aktivitaet>();
  const blobs = new Map<number, AktivitaetBlobs>();
  const tage = new Set<string>();
  return {
    zeilen,
    blobs,
    tage,
    async readRange(_u, start, end) {
      return [...zeilen.values()]
        .filter((a) => a.date >= start && a.date <= end)
        .sort((a, b) => a.start_local.localeCompare(b.start_local));
    },
    async read(_u, id) {
      return zeilen.get(id) ?? null;
    },
    async vorhandeneIds(_u, ids) {
      return new Set(ids.filter((id) => zeilen.has(id)));
    },
    async abgefragteTage(_u, start, end) {
      return new Set([...tage].filter((t) => t >= start && t <= end));
    },
    async schreibe(_u, aktivitaet, b) {
      zeilen.set(aktivitaet.id, aktivitaet);
      blobs.set(aktivitaet.id, b);
    },
    async markiereTage(_u, neu) {
      for (const t of neu) tage.add(t);
    },
    async leseVerlaeufe(_u, id): Promise<Verlaeufe | null> {
      return blobs.get(id)?.verlaeufe ?? null;
    },
  };
}

/** Garmin aus der Sicht des Imports: Suche, Detail, FIT — jeder Aufruf mitgezählt. */
export function garminAttrappe(treffer: RawAktivitaetSuche[], fitFehler: number[] = []) {
  const quelle = {
    sucheAktivitaeten: vi.fn(async (start: string, end: string) =>
      treffer.filter((t) => t.startTimeLocal.slice(0, 10) >= start && t.startTimeLocal.slice(0, 10) <= end),
    ),
    getAktivitaetDetail: vi.fn(async (id: number) => `{"activityId":${id}}`),
    getAktivitaetFit: vi.fn(async (id: number) => {
      if (fitFehler.includes(id)) throw new Error("Garmin Personal API HTTP 500");
      return synthetischesFitZip();
    }),
  } satisfies AktivitaetQuelle;
  return quelle;
}

