<script setup lang="ts">
import { fehlerMeldung } from '#shared/fehlerMeldung'
import { ABLAUF_HINWEIS_TAGE, KEY_LAUFZEITEN } from '#shared/garmin/keyAblauf'
import type { KeyLaufzeit } from '#shared/garmin/keyAblauf'

// Das Formular der Garmin-Verbindung (ADR-0004): Der Athlet legt sich in Garmin
// Connect selbst einen **Personal API Key** an und fügt ihn hier ein. Kein Passwort,
// keine Zwei-Faktor-Abfrage mehr — der SSO-Login ist ersatzlos entfallen.
//
// Die Anleitung steht direkt im Formular statt auf einer Hilfeseite: Wer hier landet,
// hat Garmin Connect in einem zweiten Tab offen und braucht genau diese drei Schritte,
// nicht eine Erklärung, wo die Erklärung steht.
//
// Seit Issue #82 trägt sie allein, was eine Rundmail getragen hätte: Die
// Bestandsathleten verlieren mit dem Umstieg ihre Verbindung, und wer dem Link aus
// dem Chat hierher folgt, soll ohne Vorwissen verstehen, warum und was zu tun ist.
// Drei Schritte bleiben sichtbar; was man nur braucht, wenn etwas hakt, steht unter
// „Mehr dazu" — eine lange Anleitung über einem Formular wird überflogen.
//
// Über Garmin steht hier nur, was belegt ist (ADR-0004): Ob die Garmin-Connect-App
// die Key-Seite anbietet, wissen wir nicht. Deshalb der Weg über die Website im
// Browser, ohne Behauptung über die App.
//
// Die Laufzeit hat **keine Vorauswahl**. Garmin verrät uns das Ablaufdatum nicht; wir
// rechnen es aus dieser Auswahl. Eine stillschweigend vorbelegte Laufzeit, die nicht
// zum Key passt, hieße: Die Erinnerung kommt zu spät oder gar nicht.
const emit = defineEmits<{ fertig: [] }>()

const KEY_SEITE = 'https://connect.garmin.com/app/settings/personalApiToken'

const key = ref('')
const laufzeit = ref<KeyLaufzeit | undefined>(undefined)
const sendet = ref(false)
const fehler = ref<string | null>(null)

/**
 * Liegt noch ein Login von vor dem Umstieg im KV? Dann ein Satz, *warum* neu verbunden
 * werden muss. Aus dem geteilten Verbindungs-Zustand statt als Prop, weil das Formular
 * an zwei Stellen eingebettet ist — in der Einrichtung und in der Garmin-Karte.
 */
const { verbindungen } = useVerbindungen()
const vorUmstieg = computed(() =>
  verbindungen.value.some(v => v.quelle === 'garmin' && v.vorUmstieg),
)

const laufzeiten = KEY_LAUFZEITEN.map(tage => ({ label: `${tage} Tage`, value: tage }))

/**
 * Durch — ab hier gehört die Fläche dem, der das Formular eingebettet hat. Ein
 * Formular, das nach dem geglückten Absenden wieder als Formular dasteht, liest sich
 * wie ein Fehlschlag, auch wenn oben schon der Haken kommt.
 */
const abgeschlossen = ref(false)

async function hinterlegen() {
  sendet.value = true
  fehler.value = null
  try {
    await $fetch('/api/verbindungen/garmin', {
      method: 'POST',
      body: { key: key.value, laufzeit: laufzeit.value },
    })
    // Der Key liegt jetzt im KV und muss nicht auch noch im Browser herumliegen.
    key.value = ''
    abgeschlossen.value = true
    emit('fertig')
  }
  catch (e) {
    fehler.value = fehlerMeldung(
      e,
      'Das Hinterlegen hat nicht geklappt. Bitte versuch es noch einmal.',
    )
  }
  finally {
    sendet.value = false
  }
}
</script>

<template>
  <div
    v-if="abgeschlossen"
    class="flex items-center gap-2 text-sm text-muted"
  >
    <UIcon
      name="i-lucide-loader-circle"
      class="size-5 shrink-0 animate-spin"
    />
    <p>Geschafft — wir schließen die Verbindung gerade ab.</p>
  </div>

  <form
    v-else
    class="flex flex-col gap-4"
    @submit.prevent="hinterlegen"
  >
    <UAlert
      v-if="vorUmstieg"
      color="warning"
      variant="subtle"
      icon="i-lucide-refresh-cw"
      title="Garmin einmal neu verbinden"
      description="Garmin hat den Zugang umgestellt, dein bisheriger Login gilt nicht mehr. Deine bisherigen Daten bleiben erhalten."
    />

    <ol class="flex flex-col gap-3 text-sm">
      <li class="flex gap-3">
        <span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">1</span>
        <div class="flex flex-col items-start gap-2">
          <p>Bei Garmin einen Key anlegen — Laufzeit am besten <strong>365 Tage</strong>.</p>
          <UButton
            :to="KEY_SEITE"
            target="_blank"
            trailing-icon="i-lucide-external-link"
            size="sm"
          >
            Garmin Connect öffnen
          </UButton>
        </div>
      </li>
      <li class="flex gap-3">
        <span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">2</span>
        <p>Key kopieren und unten einfügen.</p>
      </li>
      <li class="flex gap-3">
        <span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 font-semibold text-primary">3</span>
        <p>Dieselbe Laufzeit wählen wie bei Garmin.</p>
      </li>
    </ol>

    <UFormField
      label="Personal API Key"
      required
    >
      <UInput
        v-model="key"
        type="password"
        autocomplete="off"
        spellcheck="false"
        class="w-full"
      />
    </UFormField>

    <UFormField
      label="Laufzeit"
      required
    >
      <USelect
        v-model="laufzeit"
        :items="laufzeiten"
        placeholder="Laufzeit wählen"
        class="w-full"
      />
    </UFormField>

    <UAlert
      v-if="fehler"
      color="error"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      :description="fehler"
    />

    <div class="flex justify-end">
      <UButton
        type="submit"
        :loading="sendet"
        :disabled="!key.trim() || !laufzeit"
      >
        Verbinden
      </UButton>
    </div>

    <UCollapsible>
      <template #default="{ open }">
        <UButton
          color="neutral"
          variant="link"
          size="sm"
          class="px-0"
          :trailing-icon="open ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
          label="Fragen dazu"
        />
      </template>
      <template #content>
        <dl class="mt-1 space-y-2 text-sm text-muted">
          <div>
            <dt class="font-medium text-default">
              Was ist ein Personal API Key?
            </dt>
            <dd>
              Ein Schlüssel, der nur zum Lesen deiner Garmin-Daten taugt. Dein Passwort
              sehen wir nie, und du kannst den Key bei Garmin jederzeit löschen. Die Seite
              gibt es auf der Garmin-Connect-Website im Browser.
            </dd>
          </div>
          <div>
            <dt class="font-medium text-default">
              Was passiert danach?
            </dt>
            <dd>
              Wir holen deine Aktivitäten und Körperdaten des letzten Jahres nach, die
              neuesten Monate zuerst. Danach kommt Neues von selbst. {{ ABLAUF_HINWEIS_TAGE }} Tage vor Ablauf erinnern wir dich.
            </dd>
          </div>
          <div>
            <dt class="font-medium text-default">
              Warum die Laufzeit?
            </dt>
            <dd>Garmin verrät uns nicht, wann der Key abläuft — wir rechnen es daraus.</dd>
          </div>
          <div>
            <dt class="font-medium text-default">
              Der Key wird nicht angenommen?
            </dt>
            <dd>
              Meist fehlt am Anfang oder Ende ein Zeichen. Noch einmal vollständig kopieren
              oder bei Garmin einen neuen anlegen.
            </dd>
          </div>
        </dl>
      </template>
    </UCollapsible>
  </form>
</template>
