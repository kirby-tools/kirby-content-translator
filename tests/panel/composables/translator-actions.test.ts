import type { PanelLanguageInfo } from 'kirby-types'
import type { ModelResponse, PluginContextResponse } from '../../../src/panel/types'
import { describe, expect, it, vi } from 'vitest'
import { useContentTranslatorActions } from '../../../src/panel/composables/translator-actions'
import { modelOptions } from '../utils'

const ENGLISH = { code: 'en', name: 'English', default: true } as PanelLanguageInfo
const FRENCH = { code: 'fr', name: 'Français', default: false } as PanelLanguageInfo
const GERMAN = { code: 'de', name: 'Deutsch', default: false } as PanelLanguageInfo

const panel = {
  t: (key: string) => key,
  multilang: true,
  language: FRENCH,
  languages: [ENGLISH, FRENCH, GERMAN],
  plugins: { thirdParty: {} },
  api: { get: vi.fn() },
}

vi.mock('kirbyuse', async (importOriginal) => {
  const { baseKirbyuseMock } = await import('../helpers/mock-kirbyuse')
  const { createGlobalState } = await importOriginal<typeof import('kirbyuse')>()
  return {
    ...baseKirbyuseMock(),
    createGlobalState,
    usePanel: () => panel,
    useContent: () => ({
      currentContent: { value: {} },
      isEditable: { value: true },
      modelPath: { value: 'pages/example' },
    }),
    useI18n: () => ({ t: (value: unknown) => value }),
    useDialog: () => ({ openFieldsDialog: vi.fn() }),
  }
})

describe('useContentTranslatorActions', () => {
  it('offers an import from every other language for a model with importFrom all', async () => {
    const model: ModelResponse = {
      fields: {},
      options: modelOptions({ importFrom: 'all' }),
    }
    panel.api.get.mockImplementation(async (path: string) =>
      path === '__content-translator__/model' ? model : { id: 'example' },
    )
    const { initialize, actions } = useContentTranslatorActions()

    await initialize({
      config: { batch: true, DeepL: { apiKey: true } },
      kirbyTagTypes: [],
      homePageId: 'home',
      errorPageId: 'error',
    } as unknown as PluginContextResponse)

    expect(actions.value[0].map((action) => action.sourceLanguageCode)).toEqual(['en', 'de'])
  })
})
