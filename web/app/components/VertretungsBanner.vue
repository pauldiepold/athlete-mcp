<script setup lang="ts">
// Der Banner unter der Kopfzeile, solange der Operator jemanden *vertritt*: Die ganze
// Oberfläche zeigt dann die Daten des anderen, und Claude arbeitet in dessen Buch. Er
// steht auf jeder Seite, weil das Vergessen der eigentliche Fehler ist, den eine
// Vertretung erlaubt; in /admin allein sähe ihn niemand, der gerade sein Dashboard liest.
const { vertretung, beende } = useVertretung()

const bis = computed(() => vertretung.value
  ? new Date(vertretung.value.bis).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  : '')
</script>

<template>
  <div v-if="vertretung" class="border-t border-warning/40 bg-warning/10">
    <UContainer class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
      <UIcon name="i-lucide-user-round-cog" class="size-4 shrink-0 text-warning" />
      <span class="grow">
        Du vertrittst <strong>{{ vertretung.anzeigename }}</strong>: Hier und in deinem Claude
        geht es bis {{ bis }} Uhr um die Daten von {{ vertretung.anzeigename }}. Hier lässt
        sich dabei nichts ändern, geschrieben wird nur über Claude.
      </span>
      <UButton size="xs" color="warning" variant="subtle" icon="i-lucide-log-out" @click="beende">
        Beenden
      </UButton>
    </UContainer>
  </div>
</template>
