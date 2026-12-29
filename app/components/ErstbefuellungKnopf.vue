<script setup lang="ts">
import { monatsFortschritt } from '#shared/erstbefuellung'

// Die **Erstbefüllung** unter der Garmin-Karte (Issue #48, ein Jahr seit #78): was der
// Lauf gerade tut, wie weit er ist, und der Knopf, ihn noch einmal auszulösen.
//
// Warum es den Knopf gibt: Für einen Hintergrundlauf gibt es keine Zustellgarantie.
// Bricht er ab — Worker beendet, Garmin ratelimitet —, merkt es sonst niemand. Er ist
// deshalb der reguläre zweite Versuch und kein Reparatur-Sonderweg.
//
// Und warum der Zustand überhaupt sichtbar ist: Ohne ihn sähe ein Dashboard, dessen
// Daten gerade geholt werden, genauso aus wie eines, dessen Abruf gescheitert ist —
// und der Athlet drückte mitten in einen laufenden Abruf hinein. Wie die **Startseite**
// das zeigt, entscheidet ihr eigenes Ticket; hier steht die schlichte Fassung, die zum
// Ort gehört, an dem er gerade verbunden hat.
//
// Abruf, Takt und Anstoßen gehören dem Modul (`useErstbefuellung`) — diese Komponente
// wird an **zwei** Stellen montiert und dürfte davon nichts doppelt aufziehen. Hier
// steht nur, wie diese Fläche über den Fall redet: einzeilig und nebenbei.
const { lauf, offen, laeuft, fall, aktiv, laeuftAn, fehler, stand, anstossen }
  = useErstbefuellung()

/**
 * Die Zahl gehört zum Knopf und nur zu ihm: Sie sagt, wie viel ein Klick noch zu tun
 * hätte. `null` heißt „nicht feststellbar" — dann steht sie gar nicht da, statt einer
 * erfundenen Null.
 */
const fehlt = computed(() => {
  const n = offen.value
  return n === null ? '' : ` ${n} ${n === 1 ? 'Tag fehlt' : 'Tage fehlen'} noch.`
})

const meldung = computed(() => {
  const fortschritt = lauf.value ? monatsFortschritt(lauf.value) : ''
  switch (fall.value) {
    case 'laeuft':
      return `Dein letztes Jahr wird gerade geholt, die neuesten Monate zuerst — ${fortschritt} fertig.`
    case 'vollstaendig':
      return 'Dein letztes Jahr liegt vollständig vor, Körperdaten und Aktivitäten.'
    case 'nie-gelaufen':
      return `Dein letztes Jahr ist noch nicht geholt worden.${fehlt.value}`
    case 'gescheitert':
      return 'Das Holen deiner Garmin-Daten ist gescheitert. Versuch es gleich noch einmal.'
    // Die Queue hat aufgegeben oder wurde geleert (Issue #78). Ein Klick setzt fort, was
    // schon da ist, bleibt.
    case 'abgebrochen':
      return `Das Holen ist nach ${fortschritt} stehengeblieben.${fehlt.value} Du kannst es fortsetzen.`
    case 'leer-geliefert':
      return `Für diese Tage hat Garmin nichts geliefert.${fehlt.value} Ein zweiter Versuch holt sie nach.`
    // Durchgelaufen, und trotzdem fehlt etwas. Ein teilweise gescheiterter Lauf sähe
    // sonst aus wie ein geglückter, und der Athlet hätte keinen Anlass, den Knopf noch
    // einmal zu drücken.
    // `default` und nicht `case 'unvollstaendig'`: Es ist der letzte Fall der Liste,
    // und ohne ihn als Abschluss hielte die Linter-Regel die Kette für unvollständig.
    default:
      return `Geholt: ${fortschritt}.${fehlt.value} Ein zweiter Versuch holt den Rest.`
  }
})

// „Letztes Jahr holen", solange noch nie geholt wurde — während eines Laufs steht der
// Knopf ohnehin gesperrt und im Ladezustand da, aber sein Wort bleibt dasselbe wie das,
// was gerade passiert.
const knopfText = computed(() => {
  if (fall.value === 'laeuft' || fall.value === 'nie-gelaufen') return 'Letztes Jahr holen'
  if (fall.value === 'abgebrochen') return 'Fortsetzen'
  return 'Fehlendes holen'
})
</script>

<template>
  <div
    v-if="stand?.garminVerbunden"
    class="flex flex-wrap items-center justify-between gap-2"
  >
    <p class="text-sm text-muted">
      <UIcon
        v-if="laeuft"
        name="i-lucide-loader-circle"
        class="mr-1 animate-spin align-[-2px]"
      />
      {{ fehler ?? meldung }}
    </p>

    <UButton
      color="neutral"
      variant="subtle"
      size="sm"
      :loading="laeuftAn || laeuft"
      :disabled="!aktiv"
      @click="anstossen"
    >
      {{ knopfText }}
    </UButton>
  </div>
</template>
