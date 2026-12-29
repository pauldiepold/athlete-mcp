import { fehlerMeldung } from '#shared/fehlerMeldung'

interface LaufendeVertretung {
  athlet: string
  anzeigename: string
  bis: string
}

/**
 * Die laufende *Vertretung* des Operators, einmal geladen und geteilt von der
 * Admin-Fläche und dem Banner über allen Seiten. Für alle anderen gibt es nichts zu
 * holen: Der Endpunkt liegt hinter dem Admin-Guard.
 *
 * Starten und Beenden übernehmen ihr Ergebnis direkt, statt es neu zu erfragen: Der
 * Zustand liegt im KV, und ein Abruf in derselben Sekunde könnte noch den alten melden.
 * Danach werden alle Daten der Seite neu geholt, denn sie gehören ab jetzt einem
 * anderen Konto.
 */
export function useVertretung() {
  const { user } = useUserSession()
  const toast = useToast()

  const { data } = useFetch('/api/admin/vertretung', {
    key: 'vertretung',
    immediate: !!user.value?.operator,
    default: () => ({ vertretung: null as LaufendeVertretung | null }),
  })

  const vertretung = computed(() => data.value?.vertretung ?? null)

  async function uebernimm(neu: LaufendeVertretung | null) {
    data.value = { vertretung: neu }
    await refreshNuxtData()
    // Das Neuholen erfasst auch diesen Key und könnte den alten Stand zurückbringen.
    data.value = { vertretung: neu }
  }

  async function starte(athlet: string, anzeigename: string) {
    try {
      const { bis } = await $fetch('/api/admin/vertretung', { method: 'POST', body: { userId: athlet } })
      await uebernimm({ athlet, anzeigename, bis })
    }
    catch (e) {
      toast.add({ title: fehlerMeldung(e, 'Vertretung konnte nicht beginnen'), color: 'error', icon: 'i-lucide-x' })
    }
  }

  async function beende() {
    try {
      await $fetch('/api/admin/vertretung', { method: 'DELETE' })
      await uebernimm(null)
    }
    catch (e) {
      toast.add({ title: fehlerMeldung(e, 'Vertretung konnte nicht enden'), color: 'error', icon: 'i-lucide-x' })
    }
  }

  return { vertretung, starte, beende }
}
