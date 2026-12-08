import type { KirbyTagRules } from '../translation/types'
import type { PluginConfig, PluginContextResponse, VariableOptions } from '../types'
import type { CopilotReadiness } from './copilot'

export interface ResolvedVariableOptions {
  isBatchTranslationEnabled: boolean
  kirbyTags: KirbyTagRules
}

export interface StrategyAvailability {
  isCopilotReady: boolean
  hasDefaultStrategy: boolean
  hasMultipleStrategies: boolean
  hasAnyStrategy: boolean
}

export function resolveVariableOptions(
  context: PluginContextResponse,
  options: VariableOptions = {},
): ResolvedVariableOptions {
  return {
    isBatchTranslationEnabled: toBool(options.batch, context.config.batch),
    kirbyTags: {
      types: context.kirbyTagTypes,
      attributes: Object.fromEntries(
        Object.entries(options.kirbyTags ?? context.config.kirbyTags ?? {}).map(
          ([type, attributes]) => [type.toLowerCase(), attributes],
        ),
      ),
    },
  }
}

export function getStrategyAvailability(
  config: Pick<PluginConfig, 'strategy' | 'DeepL'>,
  copilotReadiness: CopilotReadiness,
): StrategyAvailability {
  const isCopilotReady = copilotReadiness === 'ready'

  // A DeepL key stays in config even when the strategy no longer uses it.
  const hasDefaultStrategy =
    config.strategy === 'custom' || (config.strategy !== 'ai' && !!config.DeepL?.apiKey)

  return {
    isCopilotReady,
    hasDefaultStrategy,
    hasMultipleStrategies: isCopilotReady && hasDefaultStrategy,
    hasAnyStrategy: isCopilotReady || hasDefaultStrategy,
  }
}

/**
 * Names what keeps each strategy from being offered. Addressed to whoever
 * configures the site, so it names the options in English rather than through
 * `panel.t`.
 */
export function describeMissingStrategy(
  config: Pick<PluginConfig, 'strategy' | 'DeepL'>,
  copilotReadiness: CopilotReadiness,
) {
  const copilotHint = {
    ready: undefined,
    missing: 'install Kirby Copilot for AI translations',
    outdated: 'update Kirby Copilot, as the installed version cannot run AI translations',
    missingApiKey:
      'add an API key to "johannschopplich.copilot.providers" for the provider Kirby Copilot uses',
    unavailable: 'check the Kirby Copilot configuration, as its Panel context could not be loaded',
  }[copilotReadiness]

  if (config.strategy === 'ai') {
    return `The "johannschopplich.content-translator.strategy" option is set to "ai", so ${copilotHint}.`
  }

  const deeplHint =
    'Set the "johannschopplich.content-translator.DeepL.apiKey" option or a custom "johannschopplich.content-translator.strategy"'

  return `${deeplHint}, or ${copilotHint}.`
}

function toBool(value: unknown, defaultValue: boolean) {
  if (value == null) return defaultValue
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') return value === 'true' || value === '1'
  if (typeof value === 'number') return value === 1

  return Boolean(value)
}
