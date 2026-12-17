import type {
  TranslationExecutionOptions,
  TranslationLanguage,
  TranslationOutcome,
  TranslationStrategy,
  TranslationUnit,
} from "../types";
import * as z from "zod/mini";
import { resolveCopilot } from "../../utils/copilot";
import { REQUIRED_COPILOT_API_VERSION } from "../../utils/copilot-contract";

export interface AIStrategyOptions {
  systemPrompt?: string;
}

// The limits of PHP's `CopilotAIStrategy`, each measured in its language's
// native string length: UTF-16 code units here, bytes in PHP.
const MAX_BATCH_SIZE = 50;
const MAX_CHARS_PER_BATCH = 100_000;

/**
 * Requires the Kirby Copilot plugin, which owns the provider credentials –
 * this plugin never talks to an AI provider directly.
 */
export class AIStrategy implements TranslationStrategy {
  private systemPrompt?: string;

  constructor(options: AIStrategyOptions = {}) {
    this.systemPrompt = options.systemPrompt;
  }

  async execute(
    units: TranslationUnit[],
    options: TranslationExecutionOptions,
  ): Promise<TranslationOutcome[]> {
    const copilot = resolveCopilot();
    if (!copilot) {
      throw new Error("Kirby Copilot plugin is required for AI translations");
    }

    // Composer conflict rules cannot guard manual plugin installs,
    // so the seam version is checked at runtime as well.
    if ((copilot.apiVersion ?? 1) < REQUIRED_COPILOT_API_VERSION) {
      throw new Error(
        "The installed Kirby Copilot version does not support AI translations anymore – please update the Kirby Copilot plugin.",
      );
    }

    const { streamText } = copilot;

    const outcomes: TranslationOutcome[] = [];
    let translatedCount = 0;
    let hasProviderAnswer = false;
    let lastReason: string | undefined;

    // The original index travels with each unit so a failed chunk leaves the
    // other outcomes in place.
    const chunks = chunkUnitsWithIndices(units);

    for (const chunk of chunks) {
      try {
        const schema = z.strictObject(
          Object.fromEntries(
            chunk.map((_, index) => [textKey(index), z.string()]),
          ),
        );

        const { output: finalOutput } = await streamText({
          userPrompt: buildTranslationPrompt(
            chunk.map(({ unit }) => unit),
            options,
          ),
          systemPrompt: this.systemPrompt?.trim(),
          outputSchema: schema,
        });

        const result = await finalOutput;
        hasProviderAnswer = true;

        for (const [i, { originalIndex }] of chunk.entries()) {
          const translation = result?.[textKey(i)];
          if (translation === undefined) {
            lastReason = "missing translation";
            outcomes[originalIndex] = { reason: lastReason };
            continue;
          }
          if (!translation.trim()) {
            lastReason = "empty translation";
            outcomes[originalIndex] = { reason: lastReason };
            continue;
          }

          outcomes[originalIndex] = translation;
          translatedCount++;
        }
      } catch (error) {
        lastReason = error instanceof Error ? error.message : String(error);
        for (const { originalIndex } of chunk) {
          outcomes[originalIndex] = { reason: lastReason };
        }
        // `translateUnits` never sees this chunk when `execute` goes on to
        // throw, so the fields it covers are named here rather than there.
        console.error(
          `Failed to translate ${chunk.map(({ unit }) => `"${unit.fieldKey}"`).join(", ")}:`,
          error,
        );
      }
    }

    // A provider that answered at least once gets its own reason. `lastReason`
    // may by then hold a later chunk's transport error, which would report the
    // run as a connection failure when the bulk of it was unusable output – and
    // that error already reached the console above.
    if (translatedCount === 0) {
      const reason = hasProviderAnswer
        ? `the provider answered, but all ${units.length} translations were unusable`
        : (lastReason ?? "unknown error");

      throw new Error(
        `AI translation failed for all ${units.length} texts: ${reason}`,
      );
    }

    return outcomes;
  }
}

/**
 * Each text gets a key of its own rather than a place in a list: Claude
 * writes an object's string values as plain text but a list as JSON, which it
 * sometimes closes wrongly.
 */
function textKey(index: number) {
  return `text${index + 1}`;
}

function buildTranslationPrompt(
  units: TranslationUnit[],
  { sourceLanguage, targetLanguage }: TranslationExecutionOptions,
) {
  const texts = Object.fromEntries(
    units.map(({ fieldKey, text }, index) => [
      textKey(index),
      { field: fieldKey, text },
    ]),
  );

  return `Translate each \`text\` from ${describeLanguage(sourceLanguage)} to ${describeLanguage(targetLanguage)}. \`field\` names the field it comes from.\n\n${JSON.stringify(texts)}`;
}

/** "Deutsch" alone may be German as written in Germany, Austria, or Switzerland. */
function describeLanguage(language: TranslationLanguage | undefined) {
  if (!language) return "the source language";

  // Keyed by server-dependent constants, so `LC_ALL` can't be told from a
  // category in another language, such as `LC_NUMERIC` set to `en_US`.
  const locale =
    Object.values(language.locale ?? {}).find((value) =>
      value.startsWith(`${language.code}_`),
    ) ?? language.code;

  // Drops the encoding: `de_CH.utf-8`
  return `${language.name} (${locale.replace(/\.[^@]*/, "")})`;
}

function chunkUnitsWithIndices<T extends TranslationUnit>(
  units: T[],
): { unit: T; originalIndex: number }[][] {
  const chunks: { unit: T; originalIndex: number }[][] = [];
  let currentChunk: { unit: T; originalIndex: number }[] = [];
  let currentSize = 0;

  for (const [index, unit] of units.entries()) {
    if (
      currentChunk.length >= MAX_BATCH_SIZE ||
      currentSize + unit.text.length > MAX_CHARS_PER_BATCH
    ) {
      if (currentChunk.length > 0) chunks.push(currentChunk);
      currentChunk = [];
      currentSize = 0;
    }
    currentChunk.push({ unit, originalIndex: index });
    currentSize += unit.text.length;
  }

  if (currentChunk.length > 0) chunks.push(currentChunk);
  return chunks;
}
