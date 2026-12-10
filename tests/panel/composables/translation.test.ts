import type { KirbyFieldProps, PanelLanguageInfo } from 'kirby-types'
import type { Mock } from 'vitest'
import type {
  BatchCandidateResponse,
  BatchStatusResponse,
  BatchWriteResponse,
  ModelOptions,
  PluginConfig,
  PluginContextResponse,
} from '../../../src/panel/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { copilotWith } from '../helpers/mock-copilot'
import { blocksField, field, modelOptions } from '../utils'

// Assigned in `beforeEach` and read lazily by the `kirbyuse` mock below.
let panel: ReturnType<typeof createPanelStub>
let currentContent: { value: Record<string, unknown> }
let modelPath: { value: string }
let updateContent: ReturnType<typeof vi.fn>
let modelData: {
  id: string
  title: string
  content: Record<string, unknown>
  template: string
  blueprint: { name: string }
}
let batchStatus: BatchStatusResponse
// A cascaded model without `options` has no button or field of its own.
let cascade: (Omit<BatchCandidateResponse, 'options'> & { options?: ModelOptions })[]
// Default-language data of the cascaded models, keyed by their path.
let cascadeModelData: Record<
  string,
  { id: string; title: string; content: Record<string, unknown> }
>
// The translate route and the batch write route share `panel.api.post`.
let translateBatch: Mock<(route: string, payload: any) => Promise<unknown>>
let batchWrite: Mock<(payload: Record<string, unknown>) => Promise<BatchWriteResponse>>

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  const { createGlobalState, toIntlLocale } = await importOriginal<typeof import('kirbyuse')>()
  return {
    ...baseKirbyuseMock(),
    createGlobalState,
    toIntlLocale,
    usePanel: () => panel,
    useContent: () => ({ currentContent, modelPath, update: updateContent }),
    useI18n: () => ({
      t: (value: unknown) => (typeof value === 'string' ? value : undefined),
    }),
  }
})

const DEFAULT_LANGUAGE: PanelLanguageInfo = {
  code: 'en',
  name: 'English',
  default: true,
} as PanelLanguageInfo

const SECONDARY_LANGUAGE: PanelLanguageInfo = {
  code: 'fr',
  name: 'Français',
  default: false,
} as PanelLanguageInfo

const THIRD_LANGUAGE: PanelLanguageInfo = {
  code: 'it',
  name: 'Italiano',
  default: false,
} as PanelLanguageInfo

function createPanelStub() {
  return {
    t: vi.fn((key: string, data?: Record<string, unknown>) =>
      data ? `${key} ${JSON.stringify(data)}` : key,
    ),
    language: { ...SECONDARY_LANGUAGE },
    languages: [DEFAULT_LANGUAGE, SECONDARY_LANGUAGE],
    translation: { code: 'en' },
    view: {
      title: 'Example | Preview',
      props: { title: 'Example | Preview', id: 'example' } as Record<string, unknown>,
      isLoading: false,
      reload: vi.fn(),
    },
    dialog: { open: vi.fn() },
    api: {
      get: vi.fn(),
      patch: vi.fn(),
      post: vi.fn(),
    },
    notification: {
      open: vi.fn(),
      success: vi.fn(),
      info: vi.fn(),
      error: vi.fn(),
      close: vi.fn(),
    },
    plugins: { thirdParty: {} },
  }
}

function createPluginContext(config: Partial<PluginConfig> = {}) {
  return {
    config: {
      batch: true,
      DeepL: { apiKey: 'test-api-key' },
      ...config,
    },
    kirbyTagTypes: ['link'],
    homePageId: 'home',
    errorPageId: 'error',
    licenseStatus: 'active',
  } as unknown as PluginContextResponse
}

/**
 * Imports a fresh composable instance per test: `vi.resetModules()` in
 * `beforeEach` clears the global `isTranslating` state, which would otherwise
 * leak between tests.
 */
async function createContentTranslator(
  {
    fields = {},
    cascade: cascadeQueries,
    ...options
  }: BlueprintOptions & { fields?: Record<string, KirbyFieldProps> } = {},
  config: Partial<PluginConfig> = {},
) {
  const { useContentTranslator } = await import('../../../src/panel/composables/translation')
  const translator = useContentTranslator()
  await translator.initialize(createPluginContext(config), {
    options: modelOptions({ ...options, hasCascade: cascadeQueries !== undefined }),
    fields,
  })
  return translator
}

/** The options of the host's blueprint, as its view button or field sets them. */
type BlueprintOptions = Partial<Omit<ModelOptions, 'hasCascade'>> & { cascade?: string | string[] }

/**
 * Kirby's own rules, so a test asserts against them rather than against a
 * literal: `k-panel-notification` skips anything typed `error` or `fatal`, and
 * coerces every falsy timeout back to `KIRBY_DEFAULT_TIMEOUT`. Clearing that
 * default is what "stays on screen" has to mean – merely non-zero would pass at
 * one millisecond.
 */
const KIRBY_DEFAULT_TIMEOUT = 4000

function lastNotification() {
  return panel.notification.open.mock.calls.at(-1)![0]
}

function reportDialog() {
  expect(panel.dialog.open).toHaveBeenCalledTimes(1)
  const { component, props } = panel.dialog.open.mock.calls[0]![0]
  expect(component).toBe('k-error-dialog')
  return props as {
    message: string
    details: { label: string; message: string[] }[]
  }
}

function staysOnScreen(notification: { type?: string; timeout?: number }) {
  return (
    notification.type !== 'error' &&
    notification.type !== 'fatal' &&
    (notification.timeout ?? 0) > KIRBY_DEFAULT_TIMEOUT
  )
}

function cascadeIntroPage(status: Partial<BatchStatusResponse> = {}) {
  cascade = [
    {
      path: 'pages/example+intro',
      title: 'Intro',
      fields: { text: field({ type: 'text', name: 'text' }) },
      status: {
        isUpdateAllowed: true,
        isTitleChangeAllowed: true,
        lockedBy: null,
        languagesWithUnsavedChanges: [],
        ...status,
      },
    },
  ]
  cascadeModelData['pages/example+intro'] = {
    id: 'example/intro',
    title: 'Intro',
    content: { text: 'Welcome' },
  }
}

describe('useContentTranslator', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()

    panel = createPanelStub()
    currentContent = { value: { text: 'Hello', title: 'Example' } }
    modelPath = { value: 'pages/example' }
    updateContent = vi.fn(async () => true)

    modelData = {
      id: 'example',
      title: 'Example',
      content: { text: 'Hello' },
      template: 'article',
      blueprint: { name: 'pages/article' },
    }
    batchStatus = {
      isUpdateAllowed: true,
      isTitleChangeAllowed: true,
      lockedBy: null,
      languagesWithUnsavedChanges: [],
    }
    translateBatch = vi.fn(async (_route: string, payload: { texts: string[] }) => ({
      texts: payload.texts.map((text) => `${text} (translated)`),
    }))
    batchWrite = vi.fn(async () => ({ status: 'saved' }))

    cascade = []
    cascadeModelData = {}

    panel.api.get.mockImplementation(async (path: string, query?: { path?: string }) => {
      if (path === '__content-translator__/batch-status')
        return query?.path === 'pages/example' ? batchStatus : { ...batchStatus, lockedBy: 'Other' }
      if (path === '__content-translator__/cascade')
        return query?.path === 'pages/example'
          ? cascade.map((model) => ({ options: modelOptions(), ...model }))
          : []
      return cascadeModelData[path] ?? modelData
    })
    panel.api.post.mockImplementation(async (route: string, payload: Record<string, unknown>) =>
      route === '__content-translator__/batch-write'
        ? batchWrite(payload)
        : translateBatch(route, payload),
    )
  })

  describe('import', () => {
    it('does not patch the slug when viewing the default language', async () => {
      panel.language = DEFAULT_LANGUAGE
      const translator = await createContentTranslator({
        title: false,
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.importModelContent('pages/example', DEFAULT_LANGUAGE, SECONDARY_LANGUAGE)

      expect(panel.api.patch).not.toHaveBeenCalled()
    })

    it("imports the default language's current content after it changed elsewhere", async () => {
      const translator = await createContentTranslator({
        title: false,
        slug: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })
      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE)

      modelData = { ...modelData, content: { text: 'Hello again' } }
      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE)

      expect(updateContent).toHaveBeenLastCalledWith({ text: 'Hello again' })
    })

    it('hands the source title to Kirby as the slug when importing from the default language into a secondary language', async () => {
      modelData.title = 'Über uns'
      const translator = await createContentTranslator({
        title: false,
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE, DEFAULT_LANGUAGE)

      expect(panel.api.patch).toHaveBeenCalledWith(
        'pages/example/slug',
        { slug: 'Über uns' },
        { language: 'fr' },
      )
    })

    it('patches no slug on the home page', async () => {
      modelData.id = 'home'
      const translator = await createContentTranslator({
        title: false,
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE, DEFAULT_LANGUAGE)

      expect(panel.api.patch).not.toHaveBeenCalled()
    })

    it('patches the slug in the language the import started in after the editor switches the language', async () => {
      updateContent.mockImplementation(async () => {
        Object.assign(panel.language, THIRD_LANGUAGE)
        return true
      })
      const translator = await createContentTranslator({
        title: false,
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE, DEFAULT_LANGUAGE)

      expect(panel.api.patch).toHaveBeenCalledWith(
        'pages/example/slug',
        { slug: 'Example' },
        { language: 'fr' },
      )
    })

    it('writes nothing when the editor opens another view before the source content arrives', async () => {
      const get = panel.api.get.getMockImplementation()!
      panel.api.get.mockImplementationOnce(async (path: string) => {
        modelPath.value = 'pages/other'
        return get(path)
      })
      const translator = await createContentTranslator({
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE, DEFAULT_LANGUAGE)

      expect(updateContent).not.toHaveBeenCalled()
      expect(panel.api.patch).not.toHaveBeenCalled()
      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'johannschopplich.content-translator.error.viewChanged',
          theme: 'negative',
        }),
      )
    })

    it('writes nothing when the editor switches the language before the source content arrives', async () => {
      const get = panel.api.get.getMockImplementation()!
      panel.api.get.mockImplementationOnce(async (path: string) => {
        Object.assign(panel.language, THIRD_LANGUAGE)
        return get(path)
      })
      const translator = await createContentTranslator({
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE, DEFAULT_LANGUAGE)

      expect(updateContent).not.toHaveBeenCalled()
      expect(panel.api.patch).not.toHaveBeenCalled()
      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'johannschopplich.content-translator.error.viewChanged',
          theme: 'negative',
        }),
      )
    })

    it('writes nothing when the editor opens another view before the import starts', async () => {
      modelPath.value = 'pages/other'
      const translator = await createContentTranslator({
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE, DEFAULT_LANGUAGE)

      expect(updateContent).not.toHaveBeenCalled()
      expect(panel.api.patch).not.toHaveBeenCalled()
      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'johannschopplich.content-translator.error.viewChanged',
          theme: 'negative',
        }),
      )
    })

    it('reports error.viewChanged rather than nothingToImport when the editor opens another view before the import starts', async () => {
      modelData.content = { untracked: 'Hello' }
      modelPath.value = 'pages/other'
      const translator = await createContentTranslator({
        title: false,
        slug: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE, DEFAULT_LANGUAGE)

      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledOnce()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'johannschopplich.content-translator.error.viewChanged',
          theme: 'negative',
        }),
      )
    })

    it('refuses to import when Kirby falls back to pages/default for the article template', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      modelData.blueprint = { name: 'pages/default' }
      const translator = await createContentTranslator({ fields: {} })

      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE, DEFAULT_LANGUAGE)

      expect(panel.notification.error).toHaveBeenCalledWith(
        'johannschopplich.content-translator.error.unresolvedFields',
      )
      expect(translateBatch).not.toHaveBeenCalled()
      expect(updateContent).not.toHaveBeenCalled()
      expect(panel.view.isLoading).toBe(false)
      error.mockRestore()
    })

    it('patches no title or slug and shows no success notification when Kirby refuses the save', async () => {
      updateContent.mockResolvedValue(false)
      const translator = await createContentTranslator({
        title: true,
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE, DEFAULT_LANGUAGE)

      expect(panel.api.patch).not.toHaveBeenCalled()
      expect(panel.notification.success).not.toHaveBeenCalled()
      expect(panel.notification.close).toHaveBeenCalled()
    })
  })

  describe('single-language translation', () => {
    it('translates the host and its cascade through Kirby Copilot with the strategy ai', async () => {
      const streamText = vi.fn(async () => ({ output: { translations: ['Bonjour'] } }))
      Object.assign(panel.plugins.thirdParty, { copilot: { ...copilotWith(), streamText } })
      cascadeIntroPage()
      const translator = await createContentTranslator({
        title: false,
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'ai')

      expect(updateContent).toHaveBeenCalledWith(expect.objectContaining({ text: 'Bonjour' }))
      expect(batchWrite).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'pages/example+intro', content: { text: 'Bonjour' } }),
      )
    })

    it('masks a KirbyTag of a type the context route registers', async () => {
      currentContent = { value: { text: 'Visit (link: /a)' } }
      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'textarea', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.api.post).toHaveBeenCalledWith(
        '__content-translator__/translate-units',
        expect.objectContaining({ texts: ['Visit <c0/>'] }),
      )
    })

    it('requests no translation and writes nothing when the editor opens another view before the translation starts', async () => {
      modelPath.value = 'pages/other'
      const translator = await createContentTranslator({
        title: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(translateBatch).not.toHaveBeenCalled()
      expect(updateContent).not.toHaveBeenCalled()
      expect(panel.api.patch).not.toHaveBeenCalled()
      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'johannschopplich.content-translator.error.viewChanged',
          theme: 'negative',
        }),
      )
      expect(panel.view.isLoading).toBe(false)
    })

    it('requests no translation and writes nothing when the editor switches to the default language before the translation starts', async () => {
      Object.assign(panel.language, DEFAULT_LANGUAGE)
      const translator = await createContentTranslator({
        title: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(translateBatch).not.toHaveBeenCalled()
      expect(updateContent).not.toHaveBeenCalled()
      expect(panel.api.patch).not.toHaveBeenCalled()
      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'johannschopplich.content-translator.error.viewChanged',
          theme: 'negative',
        }),
      )
      expect(panel.view.isLoading).toBe(false)
    })

    it('hands the translated title to Kirby as the slug', async () => {
      const translator = await createContentTranslator({
        title: false,
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.api.patch).toHaveBeenCalledWith(
        'pages/example/slug',
        { slug: 'Example (translated)' },
        { language: 'fr' },
      )
    })

    it('patches no slug on the home page', async () => {
      panel.view.props.id = 'home'
      const translator = await createContentTranslator({
        title: false,
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.api.patch).not.toHaveBeenCalled()
    })

    it('resets the translating state before reloading and notifies success after the reload', async () => {
      const { useTranslationState } = await import('../../../src/panel/composables/translation')
      const { isTranslating } = useTranslationState()

      const callOrder: string[] = []
      let isTranslatingDuringReload: boolean | undefined
      panel.view.reload.mockImplementation(() => {
        callOrder.push('reload')
        isTranslatingDuringReload = isTranslating.value
      })
      panel.notification.success.mockImplementation(() => {
        callOrder.push('success')
      })

      const translator = await createContentTranslator({
        title: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(callOrder).toEqual(['reload', 'success'])
      expect(isTranslatingDuringReload).toBe(false)
    })

    it('refuses to translate when Kirby falls back to pages/default for the article template', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      modelData.blueprint = { name: 'pages/default' }
      const translator = await createContentTranslator({ fields: {} })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.notification.error).toHaveBeenCalledWith(
        'johannschopplich.content-translator.error.unresolvedFields',
      )
      expect(translateBatch).not.toHaveBeenCalled()
      expect(updateContent).not.toHaveBeenCalled()
      expect(panel.view.isLoading).toBe(false)
      error.mockRestore()
    })

    it('stops before patching, the cascade, and the success notification when Kirby refuses the host save', async () => {
      const { useTranslationState } = await import('../../../src/panel/composables/translation')
      const { isTranslating } = useTranslationState()
      updateContent.mockResolvedValue(false)
      cascadeIntroPage()
      const translator = await createContentTranslator({
        title: true,
        slug: true,
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.notification.success).not.toHaveBeenCalled()
      expect(panel.notification.close).toHaveBeenCalled()
      expect(panel.api.patch).not.toHaveBeenCalled()
      expect(batchWrite).not.toHaveBeenCalled()
      expect(isTranslating.value).toBe(false)
      expect(panel.view.isLoading).toBe(false)
    })
  })

  describe('batch translation', () => {
    it('sends the translated title as the slug with slug true and title false', async () => {
      const translator = await createContentTranslator({
        title: false,
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(batchWrite).toHaveBeenCalledWith({
        path: 'pages/example',
        language: 'fr',
        content: { text: 'Hello (translated)' },
        title: undefined,
        slug: 'Example (translated)',
      })
      expect(panel.api.patch).not.toHaveBeenCalled()
    })

    it('masks a KirbyTag of a type the context route registers', async () => {
      modelData.content = { text: 'Visit (link: /a)' }
      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'textarea', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(translateBatch).toHaveBeenCalledWith(
        '__content-translator__/translate-units',
        expect.objectContaining({ texts: ['Visit <c0/>'] }),
      )
    })

    it('translates and saves nothing when the editor opens another view before the batch translation starts', async () => {
      modelPath.value = 'pages/other'
      const translator = await createContentTranslator({
        title: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(translateBatch).not.toHaveBeenCalled()
      expect(batchWrite).not.toHaveBeenCalled()
      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'johannschopplich.content-translator.error.viewChanged',
          theme: 'negative',
        }),
      )
      expect(panel.view.isLoading).toBe(false)
    })

    it('aborts before translating while another user edits the content', async () => {
      batchStatus.lockedBy = 'Colleague'

      const translator = await createContentTranslator({
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent(
        'pages/example',
        [SECONDARY_LANGUAGE, THIRD_LANGUAGE],
        'deepl',
      )

      expect(translateBatch).not.toHaveBeenCalled()
      expect(batchWrite).not.toHaveBeenCalled()
      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(panel.notification.info).toHaveBeenCalledWith(
        'johannschopplich.content-translator.error.batchLocked {"user":"Colleague"}',
      )
      expect(panel.view.isLoading).toBe(false)
    })

    it('aborts before translating without the update permission', async () => {
      batchStatus.isUpdateAllowed = false

      const translator = await createContentTranslator({
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(translateBatch).not.toHaveBeenCalled()
      expect(batchWrite).not.toHaveBeenCalled()
      expect(panel.notification.error).toHaveBeenCalledWith(
        'johannschopplich.content-translator.error.batchForbidden',
      )
      expect(panel.view.isLoading).toBe(false)
    })

    it('opens no batchTranslating notification when every language has unsaved changes', async () => {
      batchStatus.languagesWithUnsavedChanges = ['fr']

      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(panel.notification.open).not.toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('notification.batchTranslating'),
        }),
      )
    })

    it('keeps translating the other languages when one language fails', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      translateBatch.mockImplementation(
        async (_route: string, payload: { texts: string[]; targetLanguage: string }) => {
          if (payload.targetLanguage === 'fr') {
            throw new Error('DeepL API quota exceeded. The character limit has been reached.')
          }
          return { texts: payload.texts.map((text) => `${text} (translated)`) }
        },
      )

      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent(
        'pages/example',
        [SECONDARY_LANGUAGE, THIRD_LANGUAGE],
        'deepl',
      )

      expect(batchWrite).toHaveBeenCalledWith(expect.objectContaining({ language: 'it' }))
      expect(panel.notification.success).not.toHaveBeenCalled()
      expect(reportDialog()).toEqual({
        message: 'johannschopplich.content-translator.batchReport.message {"saved":1,"total":2}',
        details: [
          {
            label: 'Français',
            message: [
              'johannschopplich.content-translator.batchReport.failed {"message":"DeepL API quota exceeded. The character limit has been reached."}',
            ],
          },
        ],
      })
      error.mockRestore()
    })

    it('starts no further language once another user starts editing', async () => {
      batchWrite.mockResolvedValueOnce({
        status: 'locked',
        lockedBy: 'Colleague',
      })

      const translator = await createContentTranslator(
        {
          title: false,
          fields: { text: field({ type: 'text', name: 'text' }) },
        },
        { batchConcurrency: 1 },
      )

      await translator.batchTranslateModelContent(
        'pages/example',
        [SECONDARY_LANGUAGE, THIRD_LANGUAGE],
        'deepl',
      )

      expect(translateBatch).toHaveBeenCalledTimes(1)
      expect(reportDialog().details).toEqual([
        {
          label: 'Français',
          message: ['johannschopplich.content-translator.batchReport.locked {"user":"Colleague"}'],
        },
        {
          label: 'Italiano',
          message: [
            'johannschopplich.content-translator.batchReport.notStarted {"user":"Colleague"}',
          ],
        },
      ])
    })

    it('reloads the view before reporting a failed language', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const callOrder: string[] = []
      translateBatch.mockImplementation(async () => {
        throw new Error('provider down')
      })
      panel.view.reload.mockImplementation(() => {
        callOrder.push('reload')
      })
      panel.dialog.open.mockImplementation(() => {
        callOrder.push('dialog')
      })

      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(callOrder).toEqual(['reload', 'dialog'])
      error.mockRestore()
    })

    it('notifies success before reloading the view', async () => {
      // Inverse of the single-translation teardown ordering.
      const callOrder: string[] = []
      panel.view.reload.mockImplementation(() => {
        callOrder.push('reload')
      })
      panel.notification.success.mockImplementation(() => {
        callOrder.push('success')
      })

      const translator = await createContentTranslator({
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(callOrder).toEqual(['success', 'reload'])
      expect(panel.dialog.open).not.toHaveBeenCalled()
    })

    it('refuses to batch-translate when Kirby falls back to pages/default for the article template', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      modelData.blueprint = { name: 'pages/default' }
      const translator = await createContentTranslator({ fields: {} })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(panel.notification.error).toHaveBeenCalledWith(
        'johannschopplich.content-translator.error.unresolvedFields',
      )
      expect(translateBatch).not.toHaveBeenCalled()
      expect(batchWrite).not.toHaveBeenCalled()
      expect(panel.view.isLoading).toBe(false)
      error.mockRestore()
    })

    it('translates the title of a page whose own blueprint has no fields while its content still holds a text value', async () => {
      modelData.content = { title: 'Example', text: 'Hello' }

      const translator = await createContentTranslator({
        title: true,
        fields: {},
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(batchWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          language: 'fr',
          title: 'Example (translated)',
        }),
      )
    })

    it('translates the title of a page with the default template and no fields', async () => {
      modelData.content = { title: 'Example' }
      modelData.template = 'default'
      modelData.blueprint = { name: 'pages/default' }

      const translator = await createContentTranslator({
        title: true,
        fields: {},
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(batchWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          language: 'fr',
          title: 'Example (translated)',
        }),
      )
    })
  })

  describe('batch translation from the coverage dashboard', () => {
    /** Initializes without the options of a host, as the dashboard has none. */
    async function createCoverageTranslator() {
      const { useContentTranslator } = await import('../../../src/panel/composables/translation')
      const translator = useContentTranslator()
      await translator.initialize(createPluginContext())
      return translator
    }

    function coveragePages(
      statusById: Record<string, Partial<BatchStatusResponse>>,
      optionsById: Record<string, Partial<ModelOptions>> = {},
    ) {
      modelData.content = { text: 'Hello', teaser: 'Short' }
      const get = panel.api.get.getMockImplementation()!
      panel.api.get.mockImplementation(async (path: string, query?: Record<string, string>) => {
        const id = query?.id
        if (
          path !== '__content-translator__/coverage-missing-fields' ||
          !id ||
          !(id in statusById)
        ) {
          return get(path, query)
        }

        return {
          path: `pages/${id}`,
          title: id,
          fields: {
            text: field({ type: 'text', name: 'text' }),
            teaser: field({ type: 'text', name: 'teaser' }),
          },
          options: modelOptions(optionsById[id]),
          status: { ...batchStatus, ...statusById[id] },
          missingFields: [
            { language: 'fr', fields: ['teaser'], isTitleMissing: false, isSlugMissing: false },
          ],
          cascade: cascade.map((model) => ({
            options: modelOptions(),
            ...model,
            missingFields: [
              { language: 'fr', fields: ['text'], isTitleMissing: false, isSlugMissing: false },
            ],
          })),
        }
      })
    }

    it('saves only the empty fields of each page and calls refresh instead of panel.view.reload', async () => {
      coveragePages(
        { example: {}, contact: {} },
        { example: { title: true }, contact: { title: true } },
      )
      const refresh = vi.fn()
      const translator = await createCoverageTranslator()

      await translator.batchTranslateFromCoverage(
        ['example', 'contact'],
        [SECONDARY_LANGUAGE],
        'deepl',
        refresh,
      )

      expect(batchWrite.mock.calls.map(([request]) => request)).toEqual([
        {
          path: 'pages/example',
          language: 'fr',
          content: { teaser: 'Short (translated)' },
          title: undefined,
          slug: undefined,
        },
        {
          path: 'pages/contact',
          language: 'fr',
          content: { teaser: 'Short (translated)' },
          title: undefined,
          slug: undefined,
        },
      ])
      expect(refresh).toHaveBeenCalledTimes(1)
      expect(panel.view.reload).not.toHaveBeenCalled()
      expect(panel.view.isLoading).toBe(false)
    })

    it('translates each page by the options of its own blueprint', async () => {
      coveragePages({ example: {}, contact: {} }, { contact: { excludeFields: ['teaser'] } })
      const translator = await createCoverageTranslator()

      await translator.batchTranslateFromCoverage(
        ['example', 'contact'],
        [SECONDARY_LANGUAGE],
        'deepl',
        vi.fn(),
      )

      const contentByPath = Object.fromEntries(
        batchWrite.mock.calls.map(([request]) => [request.path, request.content]),
      )
      expect(contentByPath).toEqual({
        'pages/example': { teaser: 'Short (translated)' },
        'pages/contact': {},
      })
    })

    it('saves the empty fields of a cascaded model along with its page', async () => {
      cascadeIntroPage()
      cascade[0]!.fields.teaser = field({ type: 'text', name: 'teaser' })
      cascadeModelData['pages/example+intro']!.content.teaser = 'Filled'
      coveragePages({ example: {} })
      const translator = await createCoverageTranslator()

      await translator.batchTranslateFromCoverage(
        ['example'],
        [SECONDARY_LANGUAGE],
        'deepl',
        vi.fn(),
      )

      expect(batchWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          path: 'pages/example+intro',
          language: 'fr',
          content: { text: 'Welcome (translated)' },
        }),
      )
    })

    it('loads and saves a cascaded model once that two selected pages name', async () => {
      cascadeIntroPage()
      coveragePages({ example: {}, contact: {} })
      const translator = await createCoverageTranslator()

      await translator.batchTranslateFromCoverage(
        ['example', 'contact'],
        [SECONDARY_LANGUAGE],
        'deepl',
        vi.fn(),
      )

      expect(
        panel.api.get.mock.calls.filter(([path]) => path === 'pages/example+intro'),
      ).toHaveLength(1)
      expect(
        batchWrite.mock.calls.filter(([request]) => request.path === 'pages/example+intro'),
      ).toHaveLength(1)
    })

    it.each([
      [
        'unsaved changes in the default language',
        { languagesWithUnsavedChanges: ['en'] },
        'unsavedDefaultLanguageChanges',
      ],
      ['no permission to update it', { isUpdateAllowed: false }, 'forbidden'],
    ])('reports a page with %s and translates the others', async (_, status, reportKey) => {
      coveragePages({ example: {}, contact: status })
      const translator = await createCoverageTranslator()

      await translator.batchTranslateFromCoverage(
        ['example', 'contact'],
        [SECONDARY_LANGUAGE],
        'deepl',
        vi.fn(),
      )

      expect(batchWrite).toHaveBeenCalledTimes(1)
      expect(batchWrite).toHaveBeenCalledWith(expect.objectContaining({ path: 'pages/example' }))
      expect(reportDialog().details).toEqual([
        {
          label: 'contact – Français',
          message: [`johannschopplich.content-translator.batchReport.${reportKey}`],
        },
      ])
    })

    it('notifies coverage.nothingLeft when no selected page misses a field in the selected languages', async () => {
      coveragePages({ example: {} })
      const translator = await createCoverageTranslator()

      await translator.batchTranslateFromCoverage(['example'], [THIRD_LANGUAGE], 'deepl', vi.fn())

      expect(batchWrite).not.toHaveBeenCalled()
      expect(lastNotification().message).toBe(
        'johannschopplich.content-translator.coverage.nothingLeft',
      )
    })
  })

  describe('cascade', () => {
    it('writes a cascaded model into the selected language under its own path', async () => {
      cascadeIntroPage()
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(batchWrite.mock.calls.map(([request]) => request)).toEqual([
        expect.objectContaining({
          path: 'pages/example',
          content: { text: 'Hello (translated)' },
        }),
        expect.objectContaining({
          path: 'pages/example+intro',
          language: 'fr',
          content: { text: 'Welcome (translated)' },
        }),
      ])
    })

    it('keeps a field out of a cascaded model that the excludeFields of its own blueprint name', async () => {
      cascadeIntroPage()
      cascade[0]!.fields.seodescription = field({
        type: 'text',
        name: 'seodescription',
      })
      cascade[0]!.options = modelOptions({ excludeFields: ['seodescription'] })
      cascadeModelData['pages/example+intro']!.content.seodescription = 'Hand-written'
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(batchWrite).toHaveBeenLastCalledWith(
        expect.objectContaining({
          path: 'pages/example+intro',
          content: { text: 'Welcome (translated)' },
        }),
      )
    })

    it("translates a KirbyTag attribute the kirbyTags of a cascaded model's own blueprint name", async () => {
      cascadeIntroPage()
      cascade[0]!.fields.text = field({ type: 'textarea', name: 'text' })
      cascade[0]!.options = modelOptions({ kirbyTags: { link: ['text'] } })
      cascadeModelData['pages/example+intro']!.content.text = '(link: /a text: Here)'
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(translateBatch.mock.calls.flatMap(([, payload]) => payload.texts)).toContain('Here')
    })

    it("translates a field of a cascaded model that only the host blueprint's excludeFields names", async () => {
      cascadeIntroPage()
      cascade[0]!.fields.seodescription = field({
        type: 'text',
        name: 'seodescription',
      })
      cascadeModelData['pages/example+intro']!.content.seodescription = 'Summary'
      const translator = await createContentTranslator({
        cascade: 'page.children',
        excludeFields: ['seodescription'],
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(batchWrite).toHaveBeenLastCalledWith(
        expect.objectContaining({
          path: 'pages/example+intro',
          content: {
            text: 'Welcome (translated)',
            seodescription: 'Summary (translated)',
          },
        }),
      )
    })

    it('labels a report entry by model and language', async () => {
      batchStatus.languagesWithUnsavedChanges = ['fr']
      cascadeIntroPage({ languagesWithUnsavedChanges: ['en'] })
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(reportDialog().details.map(({ label }) => label)).toEqual([
        'Example – Français',
        'Intro – Français',
      ])
    })

    it('labels a host without a content title by panel.view.title', async () => {
      currentContent = { value: { text: 'Hello' } }
      panel.view.title = 'cover.jpg'
      batchStatus.languagesWithUnsavedChanges = ['fr']
      cascadeIntroPage({ languagesWithUnsavedChanges: ['en'] })
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(reportDialog().details.map(({ label }) => label)).toEqual([
        'cover.jpg – Français',
        'Intro – Français',
      ])
    })

    it('reports unsaved changes in the default language of a cascaded model', async () => {
      cascadeIntroPage({ languagesWithUnsavedChanges: ['en'] })
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(reportDialog().details).toEqual([
        {
          label: 'Intro – Français',
          message: [
            'johannschopplich.content-translator.batchReport.unsavedDefaultLanguageChanges',
          ],
        },
      ])
    })

    it('counts the translations of every model in the report message', async () => {
      cascadeIntroPage({ lockedBy: 'Colleague' })
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent(
        'pages/example',
        [SECONDARY_LANGUAGE, THIRD_LANGUAGE],
        'deepl',
      )

      expect(reportDialog().message).toBe(
        'johannschopplich.content-translator.batchReport.modelsMessage {"saved":2,"total":4}',
      )
    })

    it('names a kept field of a cascaded model by the label in its own blueprint', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      cascadeIntroPage()
      cascade[0]!.fields = {
        text: field({ type: 'text', name: 'text', label: 'Welcome text' }),
      }
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) =>
        payload.texts[0] === 'Welcome'
          ? {
              texts: payload.texts,
              rejections: [{ index: 0, reason: 'placeholder mismatch' }],
            }
          : { texts: payload.texts.map((text) => `${text} (translated)`) },
      )
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text', label: 'Body' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(lastNotification().message).toBe(
        'johannschopplich.content-translator.notification.batchPartiallyTranslated {"languages":"Intro – Français (Welcome text)"}',
      )
      warn.mockRestore()
    })

    it("saves a cascaded model in the current language while the host's fields go to the form", async () => {
      cascadeIntroPage()
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(updateContent).toHaveBeenCalledWith({
        text: 'Hello (translated)',
        title: 'Example',
      })
      expect(batchWrite.mock.calls.map(([request]) => request)).toEqual([
        expect.objectContaining({
          path: 'pages/example+intro',
          language: 'fr',
          content: { text: 'Welcome (translated)' },
        }),
      ])
    })

    it("writes nothing when the editor opens another view while a single-language translation translates the host's fields", async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      cascadeIntroPage()
      translateBatch.mockImplementationOnce(
        async (_route: string, payload: { texts: string[] }) => {
          modelPath.value = 'pages/other'
          return { texts: payload.texts.map((text) => `${text} (translated)`) }
        },
      )
      const translator = await createContentTranslator({
        cascade: 'page.children',
        title: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(updateContent).not.toHaveBeenCalled()
      expect(panel.api.patch).not.toHaveBeenCalled()
      expect(batchWrite).not.toHaveBeenCalled()
      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'johannschopplich.content-translator.error.viewChanged',
          theme: 'negative',
        }),
      )
      expect(panel.view.isLoading).toBe(false)
      error.mockRestore()
    })

    it("writes nothing when the editor switches the language while a single-language translation translates the host's fields", async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      cascadeIntroPage()
      translateBatch.mockImplementationOnce(
        async (_route: string, payload: { texts: string[] }) => {
          // Kirby switches the language by mutating `panel.language` in place.
          Object.assign(panel.language, THIRD_LANGUAGE)
          return { texts: payload.texts.map((text) => `${text} (translated)`) }
        },
      )
      const translator = await createContentTranslator({
        cascade: 'page.children',
        title: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(updateContent).not.toHaveBeenCalled()
      expect(panel.api.patch).not.toHaveBeenCalled()
      expect(batchWrite).not.toHaveBeenCalled()
      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'johannschopplich.content-translator.error.viewChanged',
          theme: 'negative',
        }),
      )
      error.mockRestore()
    })

    it('saves the title and the cascade of a single-language translation in the starting language when the editor switches the language during the title translation', async () => {
      cascadeIntroPage()
      let call = 0
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) => {
        if (++call === 2) Object.assign(panel.language, THIRD_LANGUAGE)
        return { texts: payload.texts.map((text) => `${text} (translated)`) }
      })
      const translator = await createContentTranslator({
        cascade: 'page.children',
        title: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.api.patch).toHaveBeenCalledWith(
        'pages/example/title',
        { title: 'Example (translated)' },
        { language: 'fr' },
      )
      expect(translateBatch).toHaveBeenLastCalledWith(
        '__content-translator__/translate-units',
        expect.objectContaining({ targetLanguage: 'fr' }),
      )
      expect(batchWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          path: 'pages/example+intro',
          language: 'fr',
        }),
      )
    })

    it('saves the title and the cascade of a single-language translation for the host when the editor opens another view during the title translation', async () => {
      cascadeIntroPage()
      let call = 0
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) => {
        if (++call === 2) {
          modelPath.value = 'pages/other'
        }
        return { texts: payload.texts.map((text) => `${text} (translated)`) }
      })
      const translator = await createContentTranslator({
        cascade: 'page.children',
        title: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.api.get.mock.calls.map(([route]) => route)).not.toContain('pages/other')
      expect(panel.api.patch).toHaveBeenCalledWith(
        'pages/example/title',
        { title: 'Example (translated)' },
        { language: 'fr' },
      )
      expect(batchWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          path: 'pages/example+intro',
          language: 'fr',
        }),
      )
    })

    it('reloads the view after a single-language translation with a cascade', async () => {
      cascadeIntroPage()
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.view.reload).toHaveBeenCalledTimes(1)
    })

    it('counts the cascaded models in the progress notification of a single-language translation', async () => {
      cascadeIntroPage()
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            'johannschopplich.content-translator.notification.batchTranslating {"current":1,"total":1}',
        }),
      )
    })

    it('never translates the cascade into the default language', async () => {
      cascadeIntroPage()
      panel.language = DEFAULT_LANGUAGE
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent(
        'pages/example',
        DEFAULT_LANGUAGE,
        'deepl',
        SECONDARY_LANGUAGE,
      )

      expect(batchWrite).not.toHaveBeenCalled()
    })

    it('reports a cascaded model another user edits by its title after a single-language translation', async () => {
      cascadeIntroPage({ lockedBy: 'Colleague' })
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(reportDialog().details).toEqual([
        {
          label: 'Intro',
          message: ['johannschopplich.content-translator.batchReport.locked {"user":"Colleague"}'],
        },
      ])
    })

    it('getCascadeHelp names 1 page and 2 files', async () => {
      cascadeIntroPage()
      cascade.push(
        { ...cascade[0]!, path: 'pages/example/files/cover.jpg' },
        { ...cascade[0]!, path: 'pages/example/files/plan.pdf' },
      )
      const translator = await createContentTranslator({
        cascade: ['page.children', 'page.files'],
      })

      const help = await translator.getCascadeHelp('pages/example')

      // The stubbed `panel.t` renders a key with its data, nested for `{models}`.
      expect(help).toMatch(
        /dialog\.cascadeHelp .*cascade\.and .*cascade\.pages \W+count\W+1\W.*cascade\.files \W+count\W+2\W/,
      )
    })

    it('getCascadeHelp returns undefined when the cascade request fails', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const translator = await createContentTranslator({
        cascade: 'page.children',
      })
      panel.api.get.mockRejectedValue(new Error('server error'))

      expect(await translator.getCascadeHelp('pages/example')).toBeUndefined()
      error.mockRestore()
    })

    it('getCascadeHelp returns undefined for an empty cascade', async () => {
      const translator = await createContentTranslator({
        cascade: 'page.children',
      })

      expect(await translator.getCascadeHelp('pages/example')).toBeUndefined()
    })

    it('names the cascade in the success notification of a single-language translation', async () => {
      cascadeIntroPage()
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.notification.success).toHaveBeenCalledWith(
        expect.stringMatching(
          /^johannschopplich\.content-translator\.notification\.translatedWithCascade /,
        ),
      )
    })

    it('translates only the host without the cascade option', async () => {
      cascadeIntroPage()
      const translator = await createContentTranslator({
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(batchWrite.mock.calls.map(([{ path }]) => path)).toEqual(['pages/example'])
      expect(panel.api.get.mock.calls.map(([route]) => route)).not.toContain(
        '__content-translator__/cascade',
      )
    })

    it('names only the cascade in the success notification for a host with nothing to translate', async () => {
      cascadeIntroPage()
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: {},
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.notification.success).toHaveBeenCalledWith(
        expect.stringMatching(
          /^johannschopplich\.content-translator\.notification\.translatedCascade /,
        ),
      )
    })

    it('notifies noEligibleFields for a host and a cascade with nothing to translate', async () => {
      cascadeIntroPage()
      cascadeModelData['pages/example+intro']!.content = { text: '' }
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: {},
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.notification.success).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringMatching(
            /^johannschopplich\.content-translator\.notification\.noEligibleFields/,
          ),
        }),
      )
    })

    it('reloads the view for the translated title before reporting a cascade that failed to load', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      cascadeIntroPage()
      const get = panel.api.get.getMockImplementation()!
      panel.api.get.mockImplementation(async (path: string, query?: { path?: string }) => {
        if (path === 'pages/example+intro') throw new Error('server error')
        return get(path, query)
      })
      const translator = await createContentTranslator({
        cascade: 'page.children',
        title: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.view.reload).toHaveBeenCalledTimes(1)
      expect(panel.notification.error).toHaveBeenCalledWith('server error')
      error.mockRestore()
    })

    it('reports a kept field of a cascaded model in the dialog after a single-language translation', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      cascadeIntroPage()
      cascade[0]!.fields = {
        text: field({ type: 'text', name: 'text', label: 'Welcome text' }),
      }
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) =>
        payload.texts[0] === 'Welcome'
          ? {
              texts: payload.texts,
              rejections: [{ index: 0, reason: 'placeholder mismatch' }],
            }
          : { texts: payload.texts.map((text) => `${text} (translated)`) },
      )
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text', label: 'Body' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(reportDialog().details).toEqual([
        {
          label: 'Intro',
          message: [
            'johannschopplich.content-translator.batchReport.keptSource {"field":"Welcome text","reason":"johannschopplich.content-translator.rejection.placeholderMismatch"}',
          ],
        },
      ])
      warn.mockRestore()
    })

    it('notifies for the host once the report of its cascade is closed', async () => {
      cascadeIntroPage({ lockedBy: 'Colleague' })
      const translator = await createContentTranslator({
        cascade: 'page.children',
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      // Kirby closes every notification when a dialog opens.
      expect(panel.dialog.open).toHaveBeenCalledTimes(1)
      expect(panel.notification.success).not.toHaveBeenCalled()

      panel.dialog.open.mock.calls[0]![0].on.close()

      expect(panel.notification.success).toHaveBeenCalledWith(
        'johannschopplich.content-translator.notification.translated',
      )
    })
  })

  describe('batch outcome', () => {
    it('reports a language with unsaved changes in the dialog without translating it', async () => {
      batchStatus.languagesWithUnsavedChanges = ['fr']

      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent(
        'pages/example',
        [SECONDARY_LANGUAGE, THIRD_LANGUAGE],
        'deepl',
      )

      expect(translateBatch).toHaveBeenCalledTimes(1)
      expect(translateBatch).toHaveBeenCalledWith(
        '__content-translator__/translate-units',
        expect.objectContaining({ targetLanguage: 'it' }),
      )
      expect(batchWrite).toHaveBeenCalledTimes(1)
      expect(reportDialog().details).toEqual([
        {
          label: 'Français',
          message: ['johannschopplich.content-translator.batchReport.unsavedChanges'],
        },
      ])
    })

    it('reports the fields that kept their source text next to a failed language', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      translateBatch.mockImplementation(
        async (_route: string, payload: { texts: string[]; targetLanguage: string }) => {
          if (payload.targetLanguage === 'fr') throw new Error('provider down')
          return {
            texts: payload.texts,
            rejections: [{ index: 0, reason: 'placeholder mismatch' }],
          }
        },
      )

      const translator = await createContentTranslator({
        title: false,
        fields: {
          text: field({ type: 'textarea', name: 'text', label: 'Body' }),
        },
      })

      await translator.batchTranslateModelContent(
        'pages/example',
        [SECONDARY_LANGUAGE, THIRD_LANGUAGE],
        'deepl',
      )

      expect(reportDialog().details).toEqual([
        {
          label: 'Français',
          message: [
            'johannschopplich.content-translator.batchReport.failed {"message":"provider down"}',
          ],
        },
        {
          label: 'Italiano',
          message: [
            'johannschopplich.content-translator.batchReport.keptSource {"field":"Body","reason":"johannschopplich.content-translator.rejection.placeholderMismatch"}',
          ],
        },
      ])
      warn.mockRestore()
      error.mockRestore()
    })

    it('names a field nested in a block by the label of its blocks field', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      modelData.content = {
        text: 'Teaser',
        body: [
          {
            id: '1',
            type: 'text',
            isHidden: false,
            content: { text: 'Nested' },
          },
        ],
      }
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) => ({
        texts: payload.texts,
        rejections: [
          {
            index: payload.texts.indexOf('Nested'),
            reason: 'placeholder mismatch',
          },
        ],
      }))

      const translator = await createContentTranslator({
        title: false,
        fields: {
          text: field({ type: 'text', name: 'text', label: 'Teaser' }),
          body: {
            ...blocksField('body', {
              text: { text: field({ type: 'text', name: 'text' }) },
            }),
            label: 'Body',
          },
        },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(lastNotification().message).toBe(
        'johannschopplich.content-translator.notification.batchPartiallyTranslated {"languages":"Français (Body)"}',
      )
      warn.mockRestore()
    })

    it('reports a failed title translation in the dialog', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) => {
        if (payload.texts.includes('Example')) {
          throw new Error('DeepL API quota exceeded. The character limit has been reached.')
        }
        return { texts: payload.texts.map((text) => `${text} (translated)`) }
      })

      const translator = await createContentTranslator({
        title: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(reportDialog().details).toEqual([
        {
          label: 'Français',
          message: [
            'johannschopplich.content-translator.batchReport.keptSource {"field":"title","reason":"DeepL API quota exceeded. The character limit has been reached."}',
          ],
        },
      ])
      warn.mockRestore()
    })

    it('names each language with the fields that kept their source text in a notice', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) => ({
        texts: payload.texts,
        rejections: [{ index: 0, reason: 'placeholder mismatch' }],
      }))

      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'text', name: 'text', label: 'Body' }) },
      })

      await translator.batchTranslateModelContent(
        'pages/example',
        [SECONDARY_LANGUAGE, THIRD_LANGUAGE],
        'deepl',
      )

      expect(panel.dialog.open).not.toHaveBeenCalled()
      const notification = lastNotification()
      expect(notification.message).toBe(
        'johannschopplich.content-translator.notification.batchPartiallyTranslated {"languages":"Français (Body) and Italiano (Body)"}',
      )
      expect(staysOnScreen(notification)).toBe(true)
      warn.mockRestore()
    })

    it('names the first three fields of a language and counts the rest', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const names = ['a', 'b', 'c', 'd', 'e']
      modelData.content = Object.fromEntries(names.map((name) => [name, name]))
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) => ({
        texts: payload.texts,
        rejections: payload.texts.map((_, index) => ({
          index,
          reason: 'placeholder mismatch',
        })),
      }))

      const translator = await createContentTranslator({
        title: false,
        fields: Object.fromEntries(
          names.map((name) => [name, field({ type: 'text', name, label: name.toUpperCase() })]),
        ),
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(lastNotification().message).toBe(
        'johannschopplich.content-translator.notification.batchPartiallyTranslated {"languages":"Français (johannschopplich.content-translator.notification.andMore {\\"fields\\":\\"A, B, C\\",\\"count\\":2})"}',
      )
      warn.mockRestore()
    })

    it('names each invalid field and the slugError in the dialog', async () => {
      batchWrite.mockResolvedValue({
        status: 'saved',
        invalidFields: {
          teaser: {
            label: 'Teaser',
            message: { maxlength: 'Please enter a shorter value.' },
          },
        },
        slugError: 'The URL appendix exists',
      })

      const translator = await createContentTranslator({
        title: false,
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(panel.notification.success).not.toHaveBeenCalled()
      expect(reportDialog().details).toEqual([
        {
          label: 'Français',
          message: [
            'johannschopplich.content-translator.batchReport.notChanged {"field":"slug","message":"The URL appendix exists"}',
            'johannschopplich.content-translator.batchReport.invalidField {"field":"Teaser","message":"Please enter a shorter value."}',
          ],
        },
      ])
    })

    it('names the user who started editing while the batch ran', async () => {
      batchWrite.mockResolvedValue({ status: 'locked', lockedBy: 'Colleague' })

      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(reportDialog().details).toEqual([
        {
          label: 'Français',
          message: ['johannschopplich.content-translator.batchReport.locked {"user":"Colleague"}'],
        },
      ])
    })

    it('reports nothing to translate without opening the report dialog', async () => {
      modelData.content = { text: '2024' }

      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent('pages/example', [SECONDARY_LANGUAGE], 'deepl')

      expect(panel.notification.success).not.toHaveBeenCalled()
      expect(panel.dialog.open).not.toHaveBeenCalled()
      expect(lastNotification().message).toBe(
        'johannschopplich.content-translator.notification.nothingToTranslate',
      )
    })
  })

  describe('rejection reporting', () => {
    it('names the field, the language and the reason in the console', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) => ({
        texts: payload.texts,
        rejections: [{ index: 0, reason: 'placeholder mismatch' }],
      }))

      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(warn).toHaveBeenCalledWith(
        'Rejected "text" (fr): placeholder mismatch. Keeping source text.',
      )
      warn.mockRestore()
    })

    it('names a rejection when a later step of the same run throws', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      // The content call is rejected, the title call succeeds – so the run
      // reaches the title patch, which is the later step that throws.
      let call = 0
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) =>
        ++call === 1
          ? {
              texts: payload.texts,
              rejections: [{ index: 0, reason: 'placeholder mismatch' }],
            }
          : { texts: payload.texts.map((text) => `${text} (translated)`) },
      )
      panel.api.patch.mockRejectedValue(new Error('permission denied'))

      const translator = await createContentTranslator({
        title: true,
        slug: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.notification.error).toHaveBeenCalledWith('permission denied')
      expect(warn).toHaveBeenCalledWith(
        'Rejected "text" (fr): placeholder mismatch. Keeping source text.',
      )
      warn.mockRestore()
      error.mockRestore()
    })

    it('warns for a surviving language when another language fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      translateBatch.mockImplementation(
        async (_route: string, payload: { texts: string[]; targetLanguage: string }) => {
          if (payload.targetLanguage === 'fr') throw new Error('provider down')
          return {
            texts: payload.texts,
            rejections: [{ index: 0, reason: 'empty translation' }],
          }
        },
      )

      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.batchTranslateModelContent(
        'pages/example',
        [SECONDARY_LANGUAGE, THIRD_LANGUAGE],
        'deepl',
      )

      expect(warn).toHaveBeenCalledWith(
        'Rejected "text" of "pages/example" (it): empty translation. Keeping source text.',
      )
      warn.mockRestore()
      error.mockRestore()
    })
  })

  describe('translation outcome', () => {
    it('reports nothing to translate when every field value is untranslatable', async () => {
      currentContent = { value: { text: '2024' } }
      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.api.post).not.toHaveBeenCalled()
      expect(panel.notification.success).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'johannschopplich.content-translator.notification.nothingToTranslate',
        }),
      )
    })

    it('lists fieldTypes in the notice when no field is eligible', async () => {
      currentContent = { value: { price: '49' } }
      const translator = await createContentTranslator({
        title: false,
        fieldTypes: ['text', 'textarea'],
        fields: { price: field({ type: 'number', name: 'price' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.api.post).not.toHaveBeenCalled()
      expect(lastNotification().message).toBe(
        'johannschopplich.content-translator.notification.noEligibleFields {"fieldTypes":"text, textarea"}',
      )
    })

    it('counts a field in excludeFields as not eligible', async () => {
      const translator = await createContentTranslator({
        title: false,
        excludeFields: ['text'],
        fieldTypes: ['text'],
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(lastNotification().message).toBe(
        'johannschopplich.content-translator.notification.noEligibleFields {"fieldTypes":"text"}',
      )
    })

    it('reports 1 of 2 translation units as keeping its source text in Body', async () => {
      currentContent = { value: { text: 'Hello', intro: 'World' } }
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) => ({
        texts: payload.texts,
        rejections: [{ index: 0, reason: 'placeholder mismatch' }],
      }))

      const translator = await createContentTranslator({
        title: false,
        fields: {
          text: field({ type: 'text', name: 'text', label: 'Body' }),
          intro: field({ type: 'text', name: 'intro', label: 'Intro' }),
        },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.notification.success).not.toHaveBeenCalled()
      const notification = lastNotification()
      expect(notification.message).toBe(
        'johannschopplich.content-translator.notification.partiallyTranslated {"untranslated":1,"total":2,"fields":"Body"}',
      )
      expect(staysOnScreen(notification)).toBe(true)
    })

    it('reports every translation unit as untranslated', async () => {
      currentContent = { value: { text: 'Hello' } }
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) => ({
        texts: payload.texts,
        rejections: [{ index: 0, reason: 'placeholder mismatch' }],
      }))

      const translator = await createContentTranslator({
        title: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.notification.success).not.toHaveBeenCalled()
      expect(panel.notification.error).not.toHaveBeenCalled()
      const notification = lastNotification()
      expect(notification.message).toBe(
        'johannschopplich.content-translator.notification.noSegmentTranslated {"total":1}',
      )
      expect(staysOnScreen(notification)).toBe(true)
    })

    it('reports the title as untranslated when its translation throws', async () => {
      let call = 0
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) => {
        if (++call > 1) throw new Error('provider unavailable')
        return { texts: payload.texts.map((text) => `${text} (translated)`) }
      })

      const translator = await createContentTranslator({
        title: true,
        slug: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.notification.error).not.toHaveBeenCalled()
      expect(panel.api.patch).not.toHaveBeenCalledWith(
        'pages/example/title',
        expect.anything(),
        expect.anything(),
      )
      expect(lastNotification().message).toBe(
        'johannschopplich.content-translator.notification.partiallyTranslated {"untranslated":1,"total":2,"fields":"title"}',
      )
    })

    it('keeps the target slug when the title translation fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      let call = 0
      translateBatch.mockImplementation(async (_route: string, payload: { texts: string[] }) => {
        if (++call > 1) throw new Error('provider unavailable')
        return { texts: payload.texts.map((text) => `${text} (translated)`) }
      })

      const translator = await createContentTranslator({
        title: true,
        slug: true,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.translateModelContent('pages/example', SECONDARY_LANGUAGE, 'deepl')

      expect(panel.api.patch).not.toHaveBeenCalledWith(
        'pages/example/slug',
        expect.anything(),
        expect.anything(),
      )
      warn.mockRestore()
    })

    it('reports nothing to import when no content field is eligible', async () => {
      modelData.content = { untracked: 'Hello' }

      const translator = await createContentTranslator({
        title: false,
        slug: false,
        fields: { text: field({ type: 'text', name: 'text' }) },
      })

      await translator.importModelContent('pages/example', SECONDARY_LANGUAGE, DEFAULT_LANGUAGE)

      expect(updateContent).not.toHaveBeenCalled()
      expect(panel.notification.success).not.toHaveBeenCalled()
      expect(panel.notification.open).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'johannschopplich.content-translator.notification.nothingToImport',
        }),
      )
    })
  })
})
