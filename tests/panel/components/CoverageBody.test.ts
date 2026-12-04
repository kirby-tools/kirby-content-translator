// @vitest-environment happy-dom
import type { CoverageLabels, TranslationTreeEntry } from '../../../src/panel/types'
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import CoverageBody from '../../../src/panel/components/Ui/CoverageBody.vue'

const KButton = defineComponent({
  props: { text: String, disabled: Boolean },
  emits: ['click'],
  setup:
    (props, { emit }) =>
    () =>
      h(
        'button',
        {
          class: 'k-button',
          disabled: props.disabled,
          onClick: (event: Event) => emit('click', event),
        },
        props.text,
      ),
})

const KSection = defineComponent({
  setup:
    (_, { slots }) =>
    () =>
      h('section', [slots.options?.(), slots.default?.()]),
})

const LABELS: CoverageLabels = {
  title: 'Translation Coverage',
  pagesToTranslate: 'Pages to Translate',
  allTranslated: 'All pages translated',
  pagesIncomplete: (count) => `${count} incomplete`,
  select: 'Select pages to translate',
  translate: 'Translate empty fields',
  cancel: 'Cancel',
}

function entry(id: string, missingLanguages: TranslationTreeEntry['missingLanguages']) {
  return {
    id,
    label: id,
    icon: null,
    link: `/pages/${id}`,
    hasChildren: false,
    incompleteDescendantCount: 0,
    missingLanguages,
    isOpen: false,
    isLoading: false,
    children: null,
  } satisfies TranslationTreeEntry
}

const NOTES = entry('notes', [{ code: 'fr', name: 'Français' }])
const FIRST_POST = entry('blog/first-post', [{ code: 'fr', name: 'Français' }])
const BLOG = { ...entry('blog', []), hasChildren: true, isOpen: true, children: [FIRST_POST] }

function mountBody(props: Record<string, unknown> = {}) {
  return mount(CoverageBody, {
    props: {
      languages: [{ code: 'fr', name: 'Français', percentage: 50, incompletePageCount: 1 }],
      tree: [NOTES, BLOG],
      labels: LABELS,
      ...props,
    },
    global: { stubs: { 'k-button': KButton, 'k-section': KSection } },
  })
}

function button(wrapper: ReturnType<typeof mountBody>, text: string) {
  return wrapper.findAll('button.k-button').find((candidate) => candidate.text().startsWith(text))!
}

it('offers a checkbox once selecting, disabled on a page without empty fields of its own', async () => {
  const wrapper = mountBody({ isTranslationAvailable: true })
  expect(wrapper.findAll('input[type="checkbox"]')).toHaveLength(0)

  await button(wrapper, 'Select pages to translate').trigger('click')

  expect(
    wrapper
      .findAll('input[type="checkbox"]')
      .map((checkbox) => [
        checkbox.attributes('aria-label'),
        (checkbox.element as HTMLInputElement).disabled,
      ]),
  ).toEqual([
    ['notes', false],
    ['blog', true],
    ['blog/first-post', false],
  ])
})

it('emits the selected pages in tree order', async () => {
  const wrapper = mountBody({ isTranslationAvailable: true })
  await button(wrapper, 'Select pages to translate').trigger('click')

  await wrapper.find('input[aria-label="blog/first-post"]').setValue(true)
  await wrapper.find('input[aria-label="notes"]').setValue(true)
  await button(wrapper, 'Translate empty fields').trigger('click')

  expect(wrapper.emitted('translate')).toEqual([[[NOTES, FIRST_POST]]])
})

it('selects a page by its label while selecting, and opens no page', async () => {
  const wrapper = mountBody({ isTranslationAvailable: true })
  await button(wrapper, 'Select pages to translate').trigger('click')

  const [notesFolder, blogFolder] = wrapper.findAll('.k-tree-folder')
  await notesFolder!.trigger('click')
  await blogFolder!.trigger('click')

  expect(wrapper.emitted('navigate')).toBeUndefined()
  expect(button(wrapper, 'Translate empty fields').text()).toBe('Translate empty fields (1)')
})

it('selects a page by its language tag while selecting', async () => {
  const wrapper = mountBody({ isTranslationAvailable: true })
  await button(wrapper, 'Select pages to translate').trigger('click')

  await wrapper.find('k-tag').trigger('click')

  expect(wrapper.emitted('navigate')).toBeUndefined()
  expect(button(wrapper, 'Translate empty fields').text()).toBe('Translate empty fields (1)')
})

it('disables Translate empty fields once no page is selected', async () => {
  const wrapper = mountBody({ isTranslationAvailable: true })
  await button(wrapper, 'Select pages to translate').trigger('click')
  const checkbox = wrapper.find('input[aria-label="notes"]')

  await checkbox.setValue(true)
  await checkbox.setValue(false)

  expect(button(wrapper, 'Translate empty fields').attributes('disabled')).toBe('')
})

it('ends the selection once the run finishes', async () => {
  const wrapper = mountBody({ isTranslationAvailable: true })
  await button(wrapper, 'Select pages to translate').trigger('click')
  await wrapper.find('input[aria-label="notes"]').setValue(true)

  await wrapper.setProps({ isTranslating: true })
  await wrapper.setProps({ isTranslating: false })

  expect(wrapper.findAll('input[type="checkbox"]')).toHaveLength(0)
  expect(button(wrapper, 'Select pages to translate').exists()).toBe(true)
})

it('offers no selection without isTranslationAvailable', () => {
  const wrapper = mountBody()

  expect(wrapper.findAll('button.k-button')).toHaveLength(0)
})
