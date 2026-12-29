/**
 * Die Anzeigenamen derer, die im Trainingsbuch in *Vertretung* geschrieben haben, einmal
 * geladen für alle Einträge einer Seite. Leer, wenn es nie eine Vertretung gab.
 */
export function useVertreterNamen() {
  const { data } = useFetch('/api/steuerung/vertreter', {
    key: 'vertreter-namen',
    default: () => ({ vertreter: {} as Record<string, string> }),
  })
  return (vertreter: string | null) => vertreter ? (data.value?.vertreter[vertreter] ?? vertreter) : null
}
