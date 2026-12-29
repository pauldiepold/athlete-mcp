<script setup lang="ts">
// Die Grundlagen des Trainingsbuchs, nur zum Lesen (Issue #92): nach den Gruppen der
// Art-Registry, was gilt zuerst, was nicht mehr gilt eingeklappt. Geschrieben wird das
// Trainingsbuch nur von Claude im Chat (ADR-0011). Alte Grundlagen bleiben lesbar:
// während des Umzugs oben, danach eingeklappt unten.
//
// Am Nutzer heißt der Steuerungsplan seit Issue #59 **Grundlagen**. Route und
// Repo-Sprache bleiben `steuerung`.
const { data } = await useFetch('/api/steuerung/grundlagen')

useHead({ title: 'Grundlagen' })

const hatEintraege = computed(() => (data.value?.gruppen.length ?? 0) > 0)
const altOben = computed(() => !!data.value?.legacy && (data.value.imUmzug || !hatEintraege.value))
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <AthletHeader bereich="steuerung" />

    <UContainer class="flex w-full max-w-5xl flex-1 flex-col gap-6 py-6">
      <WochenWahl :wochen="data?.wochen ?? []" />

      <template v-if="altOben">
        <UAlert
          v-if="data?.imUmzug"
          color="neutral"
          variant="subtle"
          icon="i-lucide-info"
          title="Deine Grundlagen werden gerade übertragen"
          description="Claude überträgt sie beim nächsten Gespräch über deine Woche oder Saison. Bis dahin stehen sie hier im bisherigen Format."
        />
        <MarkdownPreview :source="data!.legacy!" />
      </template>

      <section
        v-for="g in data?.gruppen ?? []"
        :key="g.gruppe"
        class="flex flex-col gap-2"
      >
        <h2 class="text-lg font-semibold">
          {{ g.gruppe }}
        </h2>
        <BuchEintrag
          v-for="e in g.geltend"
          :key="e.eintrag.id"
          :eintrag="e"
        />
        <details v-if="g.frueher.length > 0">
          <summary class="cursor-pointer text-sm text-muted">
            Gilt nicht mehr ({{ g.frueher.length }})
          </summary>
          <div class="mt-2 flex flex-col gap-2 opacity-80">
            <BuchEintrag
              v-for="e in g.frueher"
              :key="e.eintrag.id"
              :eintrag="e"
            />
          </div>
        </details>
      </section>

      <details v-if="data?.legacy && !altOben">
        <summary class="cursor-pointer text-sm text-muted">
          Grundlagen im bisherigen Format
        </summary>
        <MarkdownPreview
          :source="data.legacy"
          class="mt-2"
        />
      </details>

      <p
        v-if="!data?.legacy && !hatEintraege"
        class="text-muted italic"
      >
        Noch keine Grundlagen. Sie entstehen im Chat mit Claude.
      </p>
    </UContainer>
  </div>
</template>
