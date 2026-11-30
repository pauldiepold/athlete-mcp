<script setup lang="ts">
import type { Verbindung } from '@shared/verbindungen'

// Die Garmin-Karte der Einstellungen als eigenes Stück, weil die Seite sie je nach
// Zustand an zwei Stellen einsetzt: ganz oben, solange Garmin eine Handlung braucht,
// sonst unten bei den Verbindungen.
defineProps<{
  verbindung: Verbindung
  aktualisieren: () => Promise<void>
}>()
</script>

<template>
  <VerbindungKarte
    id="verbindung-garmin"
    class="scroll-mt-20"
    :verbindung="verbindung"
    wofuer="Deine Aktivitäten samt Runden und deine täglichen Körperdaten — Schlaf, HRV, Ruhepuls, VO2max."
    :aktualisieren="aktualisieren"
  >
    <template #default="{ fertig }">
      <VerbindungGarmin @fertig="fertig" />
    </template>
    <template #fuss>
      <ErstbefuellungKnopf />
    </template>
  </VerbindungKarte>
</template>
