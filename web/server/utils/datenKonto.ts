import type { Vertretung } from '@shared/vertretung'

/**
 * Wessen Daten bekommt dieser Aufrufer? Ohne *Vertretung* seine eigenen, mit ihr die des
 * vertretenen Athleten, und dann steht dabei, wer vertritt.
 *
 * `darfVertreten` ist die Operator-Rolle, so wie die aufrufende Stelle sie gerade kennt.
 * Eine Vertretung entsteht nur hinter dem Admin-Guard; verliert jemand die Rolle, solange
 * sie noch läuft, gilt sie trotzdem nicht mehr.
 */
export function datenKonto(
  eigenes: string,
  darfVertreten: boolean,
  vertretung: Vertretung | null,
): { userId: string; vertreter: string | null } {
  if (!darfVertreten || !vertretung) return { userId: eigenes, vertreter: null }
  return { userId: vertretung.athlet, vertreter: eigenes }
}
