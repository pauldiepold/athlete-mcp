<script setup lang="ts">
import { fehlerMeldung } from '#shared/fehlerMeldung'
import { ABLAUF_HINWEIS_TAGE, KEY_LAUFZEITEN } from '@shared/garmin/keyAblauf'
import type { KeyLaufzeit } from '@shared/garmin/keyAblauf'

// Das Formular der Garmin-Verbindung (ADR-0004): Der Athlet legt sich in Garmin
// Connect selbst einen **Personal API Key** an und fügt ihn hier ein. Kein Passwort,
// keine Zwei-Faktor-Abfrage mehr — der SSO-Login ist ersatzlos entfallen.
//
// Die Anleitung steht direkt im Formular statt auf einer Hilfeseite: Wer hier landet,
// hat Garmin Connect in einem zweiten Tab offen und braucht genau diese drei Schritte,
// nicht eine Erklärung, wo die Erklärung steht.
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
  } catch (e) {
    fehler.value = fehlerMeldung(
      e,
      'Das Hinterlegen hat nicht geklappt. Bitte versuch es noch einmal.',
    )
  } finally {
    sendet.value = false
  }
}
</script>

<template>
  <div v-if="abgeschlossen" class="flex items-center gap-2 text-sm text-muted">
    <UIcon name="i-lucide-loader-circle" class="size-5 shrink-0 animate-spin" />
    <p>Geschafft — wir schließen die Verbindung gerade ab.</p>
  </div>

  <form v-else class="flex flex-col gap-4" @submit.prevent="hinterlegen">
    <div class="text-sm text-muted">
      <p>
        Garmin verbindest du mit einem <strong>Personal API Key</strong> — einem
        Schlüssel, der nur zum Lesen deiner Daten taugt. So legst du ihn an:
      </p>
      <ol class="mt-2 list-decimal space-y-1 pl-5">
        <li>
          Öffne in Garmin Connect die Seite
          <ULink :to="KEY_SEITE" target="_blank" class="text-primary underline">
            Personal API Token
          </ULink>
          und melde dich an, falls nötig.
        </li>
        <li>
          Lege einen neuen Key an und wähle seine Laufzeit. 365 Tage ersparen dir das
          häufige Erneuern — wir erinnern dich {{ ABLAUF_HINWEIS_TAGE }} Tage vor Ablauf.
        </li>
        <li>Kopiere den Key, füge ihn hier ein und wähle dieselbe Laufzeit.</li>
      </ol>
    </div>

    <UFormField label="Personal API Key" required>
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
      help="Dieselbe wie in Garmin Connect. Garmin verrät uns das Ablaufdatum nicht."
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
      >Verbinden</UButton>
    </div>
  </form>
</template>
