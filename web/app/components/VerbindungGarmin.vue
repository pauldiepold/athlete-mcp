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
    <UAlert
      v-if="vorUmstieg"
      color="info"
      variant="subtle"
      icon="i-lucide-info"
      title="Warum du Garmin neu verbinden musst"
      description="Garmin bietet inzwischen einen offiziellen Zugang an, und wir sind darauf umgestiegen. Dein bisheriger Garmin-Login gilt dadurch nicht mehr — seitdem kommen keine neuen Aktivitäten und Körperdaten an. Was schon da ist, bleibt erhalten. Einmal neu verbinden, und es läuft wieder."
    />

    <div class="text-sm text-muted">
      <p>
        Garmin verbindest du mit einem <strong>Personal API Key</strong> — einem
        Schlüssel, den du dir selbst in Garmin Connect anlegst. Er taugt nur zum Lesen
        deiner Daten, dein Garmin-Passwort sehen wir nie, und du kannst ihn in Garmin
        Connect jederzeit wieder löschen. Das dauert etwa zwei Minuten:
      </p>
      <ol class="mt-2 list-decimal space-y-1 pl-5">
        <li>
          Öffne in Garmin Connect die Seite
          <ULink :to="KEY_SEITE" target="_blank" class="text-primary underline">
            Personal API Token
          </ULink>.
          Sie liegt auf der Garmin-Connect-Website: Der Link öffnet sich im Browser,
          dort meldest du dich mit deinem Garmin-Konto an, falls nötig.
        </li>
        <li>
          Lege einen neuen Key an und wähle seine Laufzeit. Am bequemsten sind 365 Tage
          — dann ist das nur einmal im Jahr fällig, und wir erinnern dich
          {{ ABLAUF_HINWEIS_TAGE }} Tage vor Ablauf.
        </li>
        <li>
          Kopiere den Key vollständig, füge ihn unten ein und wähle
          <strong>dieselbe Laufzeit</strong> wie in Garmin Connect.
        </li>
      </ol>

      <UCollapsible class="mt-3">
        <template #default="{ open }">
          <UButton
            color="neutral"
            variant="link"
            size="sm"
            class="px-0"
            :trailing-icon="open ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
            label="Mehr dazu"
          />
        </template>
        <template #content>
          <dl class="mt-1 space-y-2">
            <div>
              <dt class="font-medium text-default">Was danach passiert</dt>
              <dd>
                Wir holen gleich deine Aktivitäten und Körperdaten der letzten 30 Tage
                nach — den Fortschritt siehst du an dieser Stelle, sobald der Key
                hinterlegt ist. Danach kommt Neues von selbst dazu.
              </dd>
            </div>
            <div>
              <dt class="font-medium text-default">Warum die Laufzeit zweimal</dt>
              <dd>
                Garmin verrät uns nicht, wann dein Key abläuft. Wir rechnen es aus deiner
                Auswahl hier. Weicht sie von Garmin Connect ab, kommt unsere Erinnerung
                zu früh oder erst, wenn der Key schon nicht mehr gilt.
              </dd>
            </div>
            <div>
              <dt class="font-medium text-default">Wenn es nicht klappt</dt>
              <dd>
                Meist ist der Key nicht ganz kopiert — er ist lang, und am Anfang oder
                Ende fehlt schnell ein Zeichen. Kopiere ihn noch einmal vollständig.
                Nimmt Garmin ihn weiter nicht an, lege in Garmin Connect einen neuen an.
                Der zweite häufige Fehler fällt erst später auf: eine andere Laufzeit als
                in Garmin Connect. Dann stimmt unsere Erinnerung nicht — hinterlege den
                Key einfach noch einmal mit der richtigen.
              </dd>
            </div>
          </dl>
        </template>
      </UCollapsible>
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
