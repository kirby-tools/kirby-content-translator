<script setup lang="ts">
import { licenseProps } from '@kirby-tools/licensing'
import { LicensingButtonGroup } from '@kirby-tools/licensing/components'
import { usePanel } from 'kirbyuse'
import {
  disabled as disabledProp,
  help as helpProp,
  id as idProp,
  name as nameProp,
} from 'kirbyuse/props'
import { computed } from 'vue'
import { usePluginContext } from '../composables/plugin'
import { useTranslationState } from '../composables/translation'
import { useContentTranslatorActions } from '../composables/translator-actions'
import ActionButtons from './Ui/ActionButtons.vue'
import FieldBody from './Ui/FieldBody.vue'

defineProps({
  ...disabledProp,
  ...helpProp,
  ...idProp,
  ...nameProp,
  label: {
    type: String,
    required: true,
  },
  ...licenseProps,
})

const panel = usePanel()
const hasLicenseButtons = !__PLAYGROUND__
const { isTranslating } = useTranslationState()
const {
  initialize,
  isInitialized,
  actions,
  hasDefaultLanguageInfo,
  hasAnyStrategy,
  missingStrategyMessage,
  run,
} = useContentTranslatorActions()

const info = computed(() =>
  hasDefaultLanguageInfo.value
    ? panel.t('johannschopplich.content-translator.help.defaultLanguageInfo')
    : undefined,
)

const hasSecondaryLanguage = panel.languages.length > 1

if (hasSecondaryLanguage) {
  ;(async () => {
    try {
      await initialize(await usePluginContext())
    } catch (error) {
      panel.error(error as Error)
    }
  })()
}
</script>

<template>
  <FieldBody :id="id" :disabled="disabled" :help="help" :label="label" :name="name">
    <template v-if="hasLicenseButtons" #options>
      <LicensingButtonGroup
        :dialog="licenseDialog"
        :license-status="licenseStatus"
        pricing-url="https://kirby.tools/content-translator/buy"
        variant="filled"
      />
    </template>

    <k-box v-if="!hasSecondaryLanguage" theme="empty">
      <k-text>This field requires a second language to translate into.</k-text>
    </k-box>
    <div v-else-if="isInitialized" class="[&>*+*]:kct-mt-[var(--spacing-1)]">
      <k-box v-if="!hasAnyStrategy" theme="empty">
        <k-text>{{ missingStrategyMessage }}</k-text>
      </k-box>
      <ActionButtons :actions="actions" :is-translating="isTranslating" :info="info" @run="run" />
    </div>
  </FieldBody>
</template>
