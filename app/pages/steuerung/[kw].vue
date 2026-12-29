<script setup lang="ts">
import { isValidKw } from '#shared/steuerung/steuerungStore'
import { unvollstaendigMarke } from '#shared/garmin/unvollstaendigeWochen'
import { summenZeilen } from '#shared/steuerung/woche'
import { dauer, kmText } from '#shared/zahl'
import { wochenHinweiseFuerAthleten } from '#shared/wochenHinweise'

// Eine Woche des Trainingsbuchs, nur zum Lesen (Issue #92). Zusammengesetzt wie im
// Lese-Tool `get_week` (dieselbe `leseWoche` auf dem Server); hier liegt nur die
// Darstellung. Eine alte Woche zeigt ihr Markdown, die Umstiegswoche beides.
const route = useRoute()
const kw = route.params.kw as string

// Ungültiges kw-Format gar nicht erst laden (^\d{4}-W\d{2}$, wie der Store).
if (!isValidKw(kw)) {
  throw createError({ statusCode: 404, statusMessage: 'Not found' })
}

const { data } = await useFetch(`/api/steuerung/woche/${kw}`)

useHead({ title: kw })

// Der Körperdaten-Streifen (Issue #28, Richtung 2 der Steuerungs-Brücke): eigener,
// nicht blockierender Fetch — misslingt er, bleibt die Woche trotzdem lesbar.
const { data: koerperdatenData } = await useFetch('/api/koerperdaten/wochen', {
  query: { kw },
})

const w = computed(() => data.value?.woche)
// Die Hinweise der Woche sind für Claude geschrieben (Tool-Namen, Anweisungen) — im
// Browser steht die Fassung für den Athleten (Issue #120).
const hinweise = computed(() => (w.value ? wochenHinweiseFuerAthleten(w.value) : []))
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <AthletHeader bereich="steuerung" />

    <UContainer class="flex w-full max-w-5xl flex-1 flex-col gap-4 py-6">
      <WochenWahl
        :wochen="data?.wochen ?? []"
        :current-kw="kw"
      />
      <KoerperdatenStreifen
        :kw="kw"
        :woche="koerperdatenData?.wochen?.[0]"
      />

      <template v-if="w">
        <UAlert
          v-for="(h, i) in hinweise"
          :key="i"
          color="warning"
          variant="subtle"
          :description="h"
        />

        <details
          v-if="w.legacy"
          :open="!w.hatInhalt"
        >
          <summary class="cursor-pointer text-sm text-muted">
            Notizen im bisherigen Format
          </summary>
          <MarkdownPreview
            :source="w.legacy"
            class="mt-2"
          />
        </details>

        <template v-if="w.hatInhalt">
          <p class="text-sm text-muted">
            <template
              v-for="(s, i) in summenZeilen(w.summe)"
              :key="s.sport"
            >
              <template v-if="i > 0">
                ·
              </template>
              {{ s.sport }}: {{ s.aktivitaeten }} · {{ kmText(s.distanz_km) }} · {{ dauer(s.dauer_s) }}
            </template>
            <template v-if="w.summe.offeneTageAnzahl">
              · {{ unvollstaendigMarke(w.summe.offeneTageAnzahl) }}
            </template>
            <template v-if="w.coachPlan.lage === 'nicht-verbunden'">
              · ohne Coach-Plan
            </template>
            <template v-else-if="w.coachPlan.lage === 'leer'">
              · im Coach-Plan nichts eingetragen
            </template>
          </p>

          <BuchEintrag
            v-for="e in w.kopf"
            :key="e.eintrag.id"
            :eintrag="e"
          />

          <WochenTag
            v-for="t in w.tage"
            :key="t.datum"
            :tag="t"
          />

          <section
            v-if="w.uebrige.length > 0"
            class="flex flex-col gap-2 border-t border-default pt-3"
          >
            <h3 class="font-semibold">
              Außerdem diese Woche
            </h3>
            <BuchEintrag
              v-for="e in w.uebrige"
              :key="e.eintrag.id"
              :eintrag="e"
            />
          </section>

          <section
            v-if="w.ausFrueherenWochen.length > 0"
            class="flex flex-col gap-2 border-t border-default pt-3"
          >
            <h3 class="font-semibold">
              Noch offen aus früheren Wochen
            </h3>
            <BuchEintrag
              v-for="e in w.ausFrueherenWochen"
              :key="e.eintrag.id"
              :eintrag="e"
            />
          </section>
        </template>

        <p
          v-if="!w.legacy && !w.hatInhalt"
          class="text-muted italic"
        >
          In dieser Woche steht noch nichts. Einträge entstehen im Chat mit Claude.
        </p>
      </template>
    </UContainer>
  </div>
</template>
