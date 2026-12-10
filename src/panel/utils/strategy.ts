import type { TranslationStrategy } from '../translation/types'
import type { PluginConfig, StrategyName } from '../types'
import type { CopilotReadiness } from './copilot'
import { AIStrategy, DeepLStrategy } from '../translation/strategies'
import { resolveCopilotReadiness } from './copilot'

export interface StrategyAvailability {
  isCopilotReady: boolean
  hasDefaultStrategy: boolean
  hasMultipleStrategies: boolean
  hasAnyStrategy: boolean
}

export function createStrategy(
  strategyName: StrategyName,
  systemPrompt: string | undefined,
): TranslationStrategy {
  return strategyName === 'ai' ? new AIStrategy({ systemPrompt }) : new DeepLStrategy()
}

/**
 * Asks Kirby Copilot for its configuration to tell whether any strategy is
 * usable, and if none is, what keeps each from being offered.
 */
export async function resolveStrategyReadiness(config: PluginConfig) {
  const copilotReadiness = await resolveCopilotReadiness()
  const { hasAnyStrategy } = getStrategyAvailability(config, copilotReadiness)

  return {
    hasAnyStrategy,
    missingStrategyMessage: hasAnyStrategy
      ? undefined
      : describeMissingStrategy(config, copilotReadiness),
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
 * Addresses whoever configures the site, so it stays in English instead of
 * going through `panel.t`.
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
