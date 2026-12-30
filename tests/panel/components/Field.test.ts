// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import Field from '../../../src/panel/components/Field.vue'

const panelLanguages = vi.hoisted(() => ({ value: [] as { code: string }[] }))

vi.mock('kirbyuse', () => ({
  usePanel: () => ({ multilang: true, languages: panelLanguages.value, t: (key: string) => key }),
}))

vi.mock('@kirby-tools/licensing/components', () => ({
  LicensingButtonGroup: {},
}))

vi.mock('../../../src/panel/composables/plugin', () => ({
  usePluginContext: async () => ({ config: {} }),
}))

vi.mock('../../../src/panel/composables/translation', () => ({
  useTranslationState: () => ({ isTranslating: ref(false) }),
}))

vi.mock('../../../src/panel/composables/translator-actions', () => ({
  useContentTranslatorActions: () => ({
    initialize: async () => {},
    isInitialized: ref(false),
    actions: ref([]),
    hasDefaultLanguageInfo: ref(false),
    hasAnyStrategy: ref(true),
    missingStrategyMessage: ref(),
    run: vi.fn(),
  }),
}))

const KField = defineComponent({
  setup:
    (_, { slots }) =>
    () =>
      h('div', slots.default?.()),
})

function mountField(props: Record<string, unknown> = {}, stubs: Record<string, unknown> = {}) {
  return mount(Field, {
    props: {
      name: 'translator',
      label: 'Content Translator',
      licenseStatus: 'active',
      licenseDialog: '',
      ...props,
    },
    global: { stubs: { 'k-field': true, 'k-box': true, 'k-text': true, ...stubs } },
  })
}

beforeEach(() => {
  panelLanguages.value = [{ code: 'en' }, { code: 'de' }]
})

it('passes disabled on to k-field', () => {
  const wrapper = mountField({ disabled: true })

  expect(wrapper.find('k-field-stub').attributes('disabled')).toBe('true')
})

it('shows a hint in place of the actions with a single language', () => {
  panelLanguages.value = [{ code: 'en' }]

  const wrapper = mountField({}, { 'k-field': KField })

  expect(wrapper.find('k-box-stub').exists()).toBe(true)
})
