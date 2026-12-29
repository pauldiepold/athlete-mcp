<script setup lang="ts">
// Der Banner unter der Kopfzeile, solange der Operator jemanden *vertritt*: Die ganze
// Oberfläche zeigt dann die Daten des anderen, und Claude arbeitet in dessen Buch. Er
// steht auf jeder Seite, weil das Vergessen der eigentliche Fehler ist, den eine
// Vertretung erlaubt; in /admin allein sähe ihn niemand, der gerade sein Dashboard liest.
// Er nennt die Restdauer statt der Uhrzeit des Endes: „noch 20 min" sagt ohne Rechnen,
// ob es für das Gespräch noch reicht.
const { vertretung, beende } = useVertretung()

const jetzt = ref(Date.now())
let takt: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  takt = setInterval(() => {
    jetzt.value = Date.now()
  }, 30_000)
})
onBeforeUnmount(() => clearInterval(takt))

const rest = computed(() => {
  if (!vertretung.value) return ''
  const minuten = Math.max(0, Math.ceil((Date.parse(vertretung.value.bis) - jetzt.value) / 60_000))
  const stunden = Math.floor(minuten / 60)
  return stunden ? `${stunden} h ${minuten % 60} min` : `${minuten} min`
})
</script>

<template>
  <div
    v-if="vertretung"
    class="border-t border-warning/40 bg-warning/10"
  >
    <UContainer class="flex items-center gap-3 py-1.5 text-sm">
      <UIcon
        name="i-lucide-user-round-cog"
        class="size-4 shrink-0 text-warning"
      />
      <span class="min-w-0 grow truncate">
        Vertretung: <strong>{{ vertretung.anzeigename }}</strong>, hier und in Claude · noch {{ rest }}
      </span>
      <UButton
        size="xs"
        color="warning"
        variant="subtle"
        @click="beende"
      >
        Beenden
      </UButton>
    </UContainer>
  </div>
</template>
