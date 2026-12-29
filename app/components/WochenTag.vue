<script setup lang="ts">
import type { TagDerWoche } from '#shared/steuerung/woche'
import { dauer, kmText } from '#shared/zahl'

// Ein Tag der Woche, nur zum Lesen (Issue #92): Coach-Plan, das vereinbarte Soll,
// Körperdaten kurz, die Aktivitäten mit dem, was darunter steht. Die Struktur kommt aus
// `leseWoche` (dasselbe Modul wie `get_week`), hier liegt nur die Darstellung.
const props = defineProps<{ tag: TagDerWoche }>()

const t = computed(() => props.tag)
const datum = computed(() => {
  const [, m, d] = t.value.datum.split('-')
  return `${d}.${m}.`
})

const koerper = computed(() => {
  const k = t.value.koerperdaten
  if (!k) return null
  const teile = [
    k.ruhepuls !== null && `Ruhepuls ${k.ruhepuls}`,
    k.hrv !== null && `HRV ${k.hrv}`,
    k.schlaf_s !== null && `Schlaf ${dauer(k.schlaf_s)?.replace(/:\d\d$/, '')} h${k.schlaf_score !== null ? ` (${k.schlaf_score})` : ''}`,
    k.stress !== null && `Stress Ø ${k.stress}`,
    k.body_battery_geladen !== null && `Body Battery +${k.body_battery_geladen}/−${k.body_battery_verbraucht ?? '?'}`,
  ].filter(Boolean)
  return teile.length ? teile.join(' · ') : null
})

const leer = computed(() =>
  !t.value.tag && t.value.coachPlan.length === 0 && t.value.aktivitaeten.length === 0
  && t.value.darunter.length === 0 && t.value.ohneAktivitaet.length === 0 && !koerper.value)
</script>

<template>
  <section class="flex flex-col gap-2 border-t border-default pt-3">
    <h3 class="font-semibold">
      {{ t.wochentag }}, {{ datum }}
    </h3>
    <p
      v-if="leer"
      class="text-sm text-dimmed"
    >
      Nichts eingetragen.
    </p>

    <div
      v-for="(w, i) in t.coachPlan"
      :key="`c${i}`"
      class="text-sm"
    >
      <span class="text-muted">Coach-Plan:</span>
      {{ w.rest_day ? 'Ruhetag' : (w.name || 'Workout') }}<span v-if="w.is_race"> (Rennen)</span>
      <span
        v-if="w.description.trim()"
        class="text-muted"
      > – {{ w.description.trim() }}</span>
    </div>

    <template v-if="t.tag">
      <div class="text-sm text-muted">
        Vereinbart:
      </div>
      <BuchEintrag :eintrag="t.tag" />
    </template>
    <div
      v-else-if="t.sollAusCoachPlan"
      class="text-sm text-muted"
    >
      Vereinbart ist der Coach-Plan.
    </div>

    <UBadge
      v-if="t.nochNichtBesprochen"
      color="warning"
      variant="subtle"
      class="self-start"
    >
      Schlüsseleinheit noch nicht besprochen
    </UBadge>

    <div
      v-if="koerper"
      class="text-sm"
    >
      <span class="text-muted">Körperdaten:</span> {{ koerper }}
    </div>

    <div
      v-for="a in t.aktivitaeten"
      :key="a.aktivitaet.id"
      class="flex flex-col gap-2 rounded-lg bg-elevated/50 p-3"
    >
      <div class="text-sm">
        <span class="font-medium">{{ a.aktivitaet.start_local.slice(11, 16) }} · {{ a.aktivitaet.name || a.aktivitaet.type }}</span>
        <span class="text-muted">
          <template v-if="a.aktivitaet.distance_km"> · {{ kmText(a.aktivitaet.distance_km) }}</template>
          <template v-if="a.aktivitaet.duration_s !== null"> · {{ dauer(a.aktivitaet.duration_s) }}</template>
          <template v-if="a.aktivitaet.pace"> · {{ a.aktivitaet.pace }}/km</template>
          <template v-if="a.aktivitaet.avg_hr !== null"> · Ø HF {{ a.aktivitaet.avg_hr }}</template>
        </span>
      </div>
      <BuchEintrag
        v-for="e in a.darunter"
        :key="e.eintrag.id"
        :eintrag="e"
        mit-uhrzeit
      />
    </div>

    <BuchEintrag
      v-for="e in t.darunter"
      :key="e.eintrag.id"
      :eintrag="e"
      mit-uhrzeit
    />

    <template
      v-for="e in t.ohneAktivitaet"
      :key="e.eintrag.id"
    >
      <div class="text-xs text-muted">
        Die zugehörige Aktivität ist in dieser Woche nicht (mehr) zu finden.
      </div>
      <BuchEintrag
        :eintrag="e"
        mit-uhrzeit
      />
    </template>
  </section>
</template>
