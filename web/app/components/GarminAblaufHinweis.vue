<script setup lang="ts">
import { ablaufAlsDatum, ablaufHinweisFaellig, tageBisAblauf } from '@shared/garmin/keyAblauf'

// Die Erinnerung an den ablaufenden Personal API Key (ADR-0004), ab 14 Tagen vorher.
//
// Ein eigener Hinweis neben `VerbindungenHinweis` und nicht dessen dritter Fall: Die
// Verbindung ist ja nicht unterbrochen — sie wird es erst. Gelb zu warnen wäre zu
// laut für etwas, das noch zwei Wochen funktioniert; ganz zu schweigen hieße, dass
// das Archiv eines Tages still aufhört zu wachsen. Garmin mailt selbst etwa eine
// Woche vorher, aber diese Mail sieht nicht jeder.
//
// Nach dem Ablauf verschwindet er: Dann ist die Verbindung kaputt, und das meldet
// `VerbindungenHinweis` mit seinem eigenen, deutlicheren Satz.
const { verbindungen } = useVerbindungen()

const ablauf = computed(() => {
  const garmin = verbindungen.value.find(v => v.quelle === 'garmin')
  return garmin?.zustand === 'verbunden' && garmin.ablauf && ablaufHinweisFaellig(garmin.ablauf)
    ? garmin.ablauf
    : null
})

const text = computed(() => {
  if (!ablauf.value) return ''
  const tage = tageBisAblauf(ablauf.value)
  return `Er gilt noch bis zum ${ablaufAlsDatum(ablauf.value)} (${tage} ${tage === 1 ? 'Tag' : 'Tage'}). `
    + 'Leg in Garmin Connect einen neuen an und hinterlege ihn in den Einstellungen — '
    + 'sonst kommen danach keine neuen Körperdaten mehr an.'
})
</script>

<template>
  <UAlert
    v-if="ablauf"
    class="mb-6"
    color="neutral"
    variant="subtle"
    icon="i-lucide-key-round"
    title="Dein Garmin-Key läuft bald ab"
    :description="text"
    :actions="[
      { label: 'Zu den Einstellungen', to: '/einstellungen', color: 'neutral', variant: 'solid' },
    ]"
  />
</template>
