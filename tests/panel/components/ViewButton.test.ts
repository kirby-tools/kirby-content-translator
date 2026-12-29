// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import ViewButton from '../../../src/panel/components/ViewButton.vue'

const initialize = vi.hoisted(() => vi.fn(async () => {}))
const usePluginContext = vi.hoisted(() => vi.fn(async () => ({ licenseStatus: 'active' })))
const panelLanguages = vi.hoisted(() => ({ value: [] as { code: string }[] }))

vi.mock('kirbyuse', () => ({
  usePanel: () => ({
    multilang: true,
    languages: panelLanguages.value,
    t: (key: string) => key,
    view: { component: 'k-site-view' },
  }),
}))

vi.mock('@kirby-tools/licensing/components', () => ({
  LicensingDropdownItems: {},
}))

vi.mock('../../../src/panel/composables/plugin', () => ({
  usePluginContext,
}))

vi.mock('../../../src/panel/composables/translation', () => ({
  useTranslationState: () => ({ isTranslating: ref(false) }),
}))

vi.mock('../../../src/panel/composables/translator-actions', () => ({
  useContentTranslatorActions: () => ({
    initialize,
    actions: ref([]),
    missingStrategyMessage: ref(),
    run: vi.fn(),
  }),
}))

const KButton = defineComponent({
  emits: ['click'],
  setup:
    (_, { emit }) =>
    () =>
      h('button', { onClick: () => emit('click') }),
})

const KDropdown = defineComponent({
  setup: (_, { expose }) => {
    expose({ toggle: () => {} })
    return () => null
  },
})

function mountButton(props: Record<string, unknown> = {}) {
  return mount(ViewButton, {
    props,
    global: { stubs: { 'k-button': KButton, 'k-dropdown': KDropdown } },
  })
}

async function toggle(wrapper: ReturnType<typeof mountButton>) {
  await wrapper.find('button').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  panelLanguages.value = [{ code: 'en' }, { code: 'de' }]
})

it('calls initialize once from the first click and not at mount', async () => {
  const wrapper = mountButton()
  await flushPromises()

  expect(initialize).not.toHaveBeenCalled()

  await toggle(wrapper)
  await toggle(wrapper)

  expect(initialize).toHaveBeenCalledTimes(1)
})

it('renders nothing and requests no context with a single language', async () => {
  panelLanguages.value = [{ code: 'en' }]

  const wrapper = mountButton()
  await flushPromises()

  expect(wrapper.find('button').exists()).toBe(false)
  expect(usePluginContext).not.toHaveBeenCalled()
})
