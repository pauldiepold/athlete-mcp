<script setup lang="ts">
import type { EintragMitFassungen } from '#shared/steuerung/woche'
import { datumDeutsch, STATUS_ETIKETT, URHEBER_TEXT } from '~/utils/trainingsbuchAnzeige'

// Ein Eintrag des Trainingsbuchs, nur zum Lesen (Issue #92): Titel, Etikett, wer es
// gesagt hat, der Text und auf Klick die früheren Stände mit ihrem Warum. Am Nutzer
// heißen Fassungen „frühere Stände“ (Sprache am Nutzer, shared/steuerung/GLOSSARY.md).
const props = defineProps<{
  eintrag: EintragMitFassungen
  /** Uhrzeit statt Titelzeile voranstellen (Meldungen unter einer Aktivität). */
  mitUhrzeit?: boolean
}>()

const stand = computed(() => props.eintrag.eintrag.stand)
const etikett = computed(() => STATUS_ETIKETT[stand.value.status])
const uhrzeit = computed(() => props.mitUhrzeit && stand.value.datum?.length === 16 ? stand.value.datum.slice(11) : null)
// Neueste zuerst; der erste ist der jetzige Stand.
const staende = computed(() => [...(props.eintrag.fassungen ?? [])].reverse())
// Wer in *Vertretung* geschrieben hat, steht unaufdringlich dabei: am Eintrag für den
// jetzigen Stand, in den früheren Ständen je Fassung.
const vertreterName = useVertreterNamen()
const jetztVertreten = computed(() => vertreterName(staende.value[0]?.vertreter ?? null))
</script>

<template>
  <div class="rounded-md border border-default px-3 py-2">
    <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span
        v-if="uhrzeit"
        class="text-sm text-muted tabular-nums"
      >{{ uhrzeit }}</span>
      <span class="font-medium">{{ stand.titel }}</span>
      <UBadge
        v-if="etikett"
        :color="etikett.farbe"
        variant="subtle"
        size="sm"
      >
        {{ etikett.text }}
      </UBadge>
      <span class="text-xs text-dimmed">{{ URHEBER_TEXT[stand.urheber] ?? '' }}<template v-if="jetztVertreten"> · über {{ jetztVertreten }}</template></span>
    </div>
    <MarkdownPreview
      v-if="stand.text"
      :source="stand.text"
      class="mt-1 text-sm"
    />
    <details
      v-if="staende.length > 1"
      class="mt-2 text-sm"
    >
      <summary class="cursor-pointer text-muted">
        Frühere Stände ({{ staende.length - 1 }})
      </summary>
      <ol class="mt-2 space-y-2 border-l border-default pl-3">
        <li
          v-for="(f, i) in staende"
          :key="f.nr"
        >
          <div class="text-xs text-muted">
            {{ i === 0 ? 'Jetzt' : 'Stand' }} vom {{ datumDeutsch(f.zeitpunkt) }}<template v-if="f.vertreter">
              · über {{ vertreterName(f.vertreter) }}
            </template><template v-if="f.warum">
              · warum: {{ f.warum }}
            </template>
          </div>
          <template v-if="i > 0">
            <div>
              {{ f.stand.titel }}<span
                v-if="STATUS_ETIKETT[f.stand.status]"
                class="text-muted"
              > ({{ STATUS_ETIKETT[f.stand.status]!.text }})</span>
            </div>
            <MarkdownPreview
              v-if="f.stand.text"
              :source="f.stand.text"
              class="text-muted"
            />
          </template>
        </li>
      </ol>
    </details>
  </div>
</template>
