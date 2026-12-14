<?php

declare(strict_types = 1);

namespace JohannSchopplich\ContentTranslator;

use Closure;
use JohannSchopplich\ContentTranslator\Translation\Collector;
use JohannSchopplich\ContentTranslator\Translation\ContentTranslationResult;
use JohannSchopplich\ContentTranslator\Translation\Exception\TranslationException;
use JohannSchopplich\ContentTranslator\Translation\ExecutionOptions;
use JohannSchopplich\ContentTranslator\Translation\Strategies\CallableStrategy;
use JohannSchopplich\ContentTranslator\Translation\Strategies\CopilotAIStrategy;
use JohannSchopplich\ContentTranslator\Translation\Strategies\DeepLStrategy;
use JohannSchopplich\ContentTranslator\Translation\Strategy;
use JohannSchopplich\ContentTranslator\Translation\TranslatedUnits;
use JohannSchopplich\ContentTranslator\Translation\TranslationLanguage;
use JohannSchopplich\ContentTranslator\Translation\TranslationRejection;
use JohannSchopplich\ContentTranslator\Translation\TranslationUnit;
use JohannSchopplich\ContentTranslator\Translation\UntranslatableText;
use JohannSchopplich\Copilot\AI\Client as CopilotClient;
use JohannSchopplich\KirbyTools\FieldResolver;
use Kirby\Cms\App;
use Kirby\Cms\File;
use Kirby\Cms\Language;
use Kirby\Cms\Page;
use Kirby\Cms\Site;
use Kirby\Cms\Url;
use Kirby\Content\LockedContentException;
use Kirby\Exception\AuthException;
use Kirby\Exception\InvalidArgumentException;
use Kirby\Exception\LogicException;
use Kirby\Exception\NotFoundException;
use Kirby\Toolkit\Str;

final class Translator
{
    private readonly App $kirby;
    private Site|Page|File $model;
    private readonly array $fields;
    private readonly TranslatorConfig $config;

    public function __construct(
        Site|Page|File $model,
        array $options = []
    ) {
        $this->kirby = $model->kirby();
        $this->model = $model;
        $this->fields = FieldResolver::resolveModelFields($model);
        $this->config = TranslatorConfig::fromOptions($options);
    }

    public function model(): Site|Page|File
    {
        return $this->model;
    }

    /**
     * @throws TranslationException When the strategy translates no unit at all, including when the provider rejects the request
     * @throws LogicException When the configured strategy cannot be resolved: an unknown `strategy` value, or `'ai'` without the kirby-copilot plugin
     * @throws AuthException When the DeepL API key is missing
     * @throws InvalidArgumentException When a language code is not registered in the site's languages
     */
    public static function translateText(string $text, string $targetLanguage, string|null $sourceLanguage = null, Strategy|null $strategy = null): string
    {
        $result = self::translateTexts([$text], $targetLanguage, $sourceLanguage, $strategy);
        return $result[0];
    }

    /**
     * @param list<string> $texts
     * @return list<string>
     *
     * @throws TranslationException When the strategy translates no unit at all, including when the provider rejects the request
     * @throws LogicException When the configured strategy cannot be resolved: an unknown `strategy` value, or `'ai'` without the kirby-copilot plugin
     * @throws AuthException When the DeepL API key is missing
     * @throws InvalidArgumentException When a language code is not registered in the site's languages
     */
    public static function translateTexts(array $texts, string $targetLanguage, string|null $sourceLanguage = null, Strategy|null $strategy = null): array
    {
        return self::translateBatch($texts, $targetLanguage, $sourceLanguage, $strategy)->texts;
    }

    /**
     * Translates `$texts` and names the positions that kept their source text.
     *
     * The Panel needs them because a strategy running on the server hands back
     * the source text for a rejected unit, which no caller can tell apart from
     * a translation that legitimately equals its source.
     *
     * @internal Serves the batch API route, not the published surface.
     *
     * @param list<string> $texts
     *
     * @throws TranslationException When the strategy translates no unit at all, including when the provider rejects the request
     * @throws LogicException When the configured strategy cannot be resolved: an unknown `strategy` value, or `'ai'` without the kirby-copilot plugin
     * @throws AuthException When the DeepL API key is missing
     * @throws InvalidArgumentException When a language code is not registered in the site's languages
     */
    public static function translateBatch(array $texts, string $targetLanguage, string|null $sourceLanguage = null, Strategy|null $strategy = null): TranslatedUnits
    {
        if ($texts === []) {
            return new TranslatedUnits([], [], 0, 0);
        }

        return self::translateUnitsWithHooks(
            array_map(fn (string $text): TranslationUnit => new TranslationUnit($text), $texts),
            $strategy ?? self::resolveStrategy(),
            $targetLanguage,
            $sourceLanguage,
        );
    }

    /**
     * Names the strategy the Panel would reach through the translate endpoint.
     *
     * @internal Serves the Panel context, not the published surface.
     *
     * @return 'ai'|'custom'|'deepl'
     *
     * @throws LogicException When the `strategy` option holds an unknown strategy
     */
    public static function resolveStrategyName(): string
    {
        $source = self::resolveStrategySource();
        return is_string($source) ? $source : 'custom';
    }

    /**
     * @throws LockedContentException When another user edits the model in any language
     */
    public function copyContent(string $toLanguageCode, string $fromLanguageCode): void
    {
        $this->writeUnlocked(function () use ($toLanguageCode, $fromLanguageCode) {
            $content = [];

            foreach ($this->fields as $field => $props) {
                if ($this->config->isEligibleField($field, $props)) {
                    $content[$field] = $this->model->content($fromLanguageCode)->get($field)->value();
                }
            }

            $this->model = $this->model->update($content, $toLanguageCode);
        });
    }

    /**
     * @throws TranslationException When the strategy translates no unit at all, including when the provider rejects the request
     * @throws LogicException When the configured strategy cannot be resolved: an unknown `strategy` value, or `'ai'` without the kirby-copilot plugin
     * @throws LogicException When a blocks or layout field holds no JSON
     * @throws AuthException When the DeepL API key is missing
     * @throws InvalidArgumentException When a language code is not registered in the site's languages
     * @throws LockedContentException When another user edits the model in any language
     */
    public function translateContent(string $contentLanguageCode, string $toLanguageCode, string|null $fromLanguageCode = null, Strategy|null $strategy = null): ContentTranslationResult
    {
        $this->ensureUnlocked();

        [$content, $contentResult] = $this->kirby->impersonate('kirby', function () use ($contentLanguageCode, $toLanguageCode, $fromLanguageCode, $strategy) {
            $content = $this->model->content($contentLanguageCode)->toArray();
            $result = (new Collector($this->fields, $this->config))->collect($content);
            $contentResult = new ContentTranslationResult(0, 0, []);

            if ($result->translations !== []) {
                $unitResult = self::translateUnitsWithHooks(
                    array_map(fn ($collectedTranslation): TranslationUnit => $collectedTranslation->unit, $result->translations),
                    $strategy ?? self::resolveStrategy(),
                    $toLanguageCode,
                    $fromLanguageCode,
                );
                $contentResult = new ContentTranslationResult(
                    $unitResult->translatableCount,
                    $unitResult->translatedCount,
                    $unitResult->rejections,
                );

                foreach ($result->translations as $index => $collectedTranslation) {
                    ($collectedTranslation->writeBack)($unitResult->texts[$index]);
                }

                foreach ($result->finalizers as $finalize) {
                    $finalize();
                }
            }

            return [$content, $contentResult];
        });

        $this->writeUnlocked(function () use ($content, $contentLanguageCode) {
            $this->model = $this->model->update($content, $contentLanguageCode);
        });

        return $contentResult;
    }

    /**
     * @throws LockedContentException When another user edits the model in any language
     */
    public function translateTitle(string $contentLanguageCode, string $toLanguageCode, string|null $fromLanguageCode = null): void
    {
        if ($this->model::CLASS_ALIAS === 'file') {
            return;
        }

        $this->ensureUnlocked();

        $translatedTitle = $this->kirby->impersonate('kirby', function () use ($contentLanguageCode, $toLanguageCode, $fromLanguageCode): string|null {
            $originalTitle = $this->model->content($contentLanguageCode)->get('title')->value();

            if (
                ($originalTitle === null || $originalTitle === '') &&
                $fromLanguageCode !== null &&
                $fromLanguageCode !== '' &&
                $fromLanguageCode !== $contentLanguageCode
            ) {
                $originalTitle = $this->model->content($fromLanguageCode)->get('title')->value();
            }

            if ($originalTitle === null || $originalTitle === '') {
                return null;
            }

            $result = self::translateBatch(
                texts: [$originalTitle],
                targetLanguage: $toLanguageCode,
                sourceLanguage: $fromLanguageCode,
            );

            // A rejected answer hands back the source title, and writing
            // that would overwrite the target title with the wrong language.
            return $result->rejections === [] ? $result->texts[0] : null;
        });

        if ($translatedTitle !== null) {
            $this->writeUnlocked(function () use ($translatedTitle, $contentLanguageCode) {
                $this->model = $this->model->changeTitle($translatedTitle, $contentLanguageCode);
            });
        }
    }

    /**
     * @throws LockedContentException When another user edits the model in any language
     */
    public function translateSlug(string $contentLanguageCode, string $toLanguageCode, string|null $fromLanguageCode = null): void
    {
        if ($this->model::CLASS_ALIAS !== 'page' || $this->model->isHomePage() || $this->model->isErrorPage()) {
            return;
        }

        $this->ensureUnlocked();

        $translatedSlug = $this->kirby->impersonate('kirby', function () use ($contentLanguageCode, $toLanguageCode, $fromLanguageCode): string|null {
            $result = self::translateBatch(
                texts: [$this->model->slug($contentLanguageCode)],
                targetLanguage: $toLanguageCode,
                sourceLanguage: $fromLanguageCode,
            );

            return $result->rejections === [] ? $result->texts[0] : null;
        });

        if ($translatedSlug !== null) {
            $this->writeUnlocked(function () use ($translatedSlug, $contentLanguageCode) {
                $language = $this->kirby->language($contentLanguageCode);

                // TODO: Drop K4 compat in v4 – remove the guard once Kirby 5 is the floor; Kirby 4 renames the page folder for an unknown code.
                if ($language === null && $this->kirby->multilang()) {
                    throw new NotFoundException('Invalid language: ' . $contentLanguageCode);
                }

                $this->model = $this->model->changeSlug(
                    $language !== null ? self::slug($translatedSlug, $language) : $translatedSlug,
                    $contentLanguageCode
                );
            });
        }
    }

    /**
     * Sanitizes with the slug rules of the language the slug is written to.
     * Kirby reads them from the current language, which outside of a request
     * for that language is another one.
     *
     * @internal
     */
    public static function slug(string $text, Language $language): string
    {
        $previousRules = Str::$language;
        Str::$language = $language->rules();

        try {
            return Url::slug($text);
        } finally {
            Str::$language = $previousRules;
        }
    }

    /**
     * `update()` writes the latest version, which never carries a lock, so
     * Kirby's own check cannot refuse it. Runs as the current user: under
     * `kirby`, their own changes would count as another user's lock.
     */
    private function ensureUnlocked(): void
    {
        // TODO: Drop K4 compat in v4 – remove the `class_exists` check once Kirby 5 is the floor.
        if (!class_exists(LockedContentException::class)) {
            return;
        }

        $lock = $this->model->lock();

        if ($lock->isLocked()) {
            throw new LockedContentException(lock: $lock, key: 'content.lock.update');
        }
    }

    /**
     * Checks the lock right before writing as the `kirby` user, so a user who
     * opened the model while the strategy ran is not overwritten.
     */
    private function writeUnlocked(Closure $write): void
    {
        $this->ensureUnlocked();
        $this->kirby->impersonate('kirby', $write);
    }

    /**
     * @param list<TranslationUnit> $units
     */
    private static function translateUnitsWithHooks(array $units, Strategy $strategy, string $targetLanguage, string|null $sourceLanguage): TranslatedUnits
    {
        $kirby = App::instance();
        $options = self::buildOptions($targetLanguage, $sourceLanguage);

        $processedUnits = array_map(
            fn (TranslationUnit $unit): TranslationUnit => new TranslationUnit(
                text: $kirby->apply('content-translator.translate:before', [
                    'text' => $unit->text,
                    'targetLanguage' => $targetLanguage,
                    'sourceLanguage' => $sourceLanguage,
                    'type' => 'text',
                    'unit' => $unit,
                    'options' => $options,
                ], 'text'),
                fieldKey: $unit->fieldKey,
            ),
            $units,
        );

        $translatedResult = self::translateUnits($processedUnits, $strategy, $options);
        $rejectedIndexes = array_map(static fn (TranslationRejection $rejection): int => $rejection->index, $translatedResult->rejections);

        $translatedTexts = [];
        foreach ($translatedResult->texts as $index => $translatedText) {
            // A rejected unit keeps the text it was collected with, untouched by
            // either hook, while `translateUnits()` only knows the rewritten text.
            if (in_array($index, $rejectedIndexes, true)) {
                $translatedTexts[] = $units[$index]->text;
                continue;
            }

            $translatedTexts[] = $kirby->apply('content-translator.translate:after', [
                'text' => $translatedText,
                'originalText' => $units[$index]->text,
                'targetLanguage' => $targetLanguage,
                'sourceLanguage' => $sourceLanguage,
                'type' => 'text',
                'unit' => $processedUnits[$index],
                'options' => $options,
            ], 'text');
        }

        return new TranslatedUnits(
            $translatedTexts,
            $translatedResult->rejections,
            $translatedResult->translatableCount,
            $translatedResult->translatedCount,
        );
    }

    /**
     * Sends only the units worth translating to the strategy, splicing source
     * text into the untranslatable slots so callers keep a 1:1 mapping with `$units`.
     *
     * Also enforces the KirbyTag placeholder invariant here rather than inside
     * a strategy, so every strategy is covered – including user-supplied ones.
     *
     * @param list<TranslationUnit> $units
     */
    private static function translateUnits(array $units, Strategy $strategy, ExecutionOptions $options): TranslatedUnits
    {
        $results = array_map(static fn (TranslationUnit $unit): string => $unit->text, $units);
        $rejections = [];

        $translatableIndexes = [];
        $translatableUnits = [];

        foreach ($units as $index => $unit) {
            if (!UntranslatableText::matches($unit->text)) {
                $translatableIndexes[] = $index;
                $translatableUnits[] = $unit;
            }
        }

        if ($translatableUnits === []) {
            return new TranslatedUnits($results, [], 0, 0);
        }

        $translations = $strategy->execute($translatableUnits, $options);
        $translatedCount = 0;

        // Iterate our own indexes: a `Strategy` that ignores the `list<string>`
        // contract must not be able to write outside the result list.
        foreach ($translatableIndexes as $position => $index) {
            $unit = $translatableUnits[$position];

            if (!array_key_exists($position, $translations)) {
                $rejections[] = self::reject($unit, $index, 'missing translation');
                continue;
            }

            $translation = $translations[$position];

            // A strategy that hands back `null` has already fired the hook with
            // the real reason, so warning again would report one rejection twice.
            if ($translation === null) {
                $rejections[] = new TranslationRejection($index, 'missing translation', $unit->fieldKey);
                continue;
            }

            if (!is_string($translation)) {
                $rejections[] = self::reject($unit, $index, 'non-string translation');
                continue;
            }

            // `UntranslatableText` already dropped the blank sources, so a unit
            // that reaches a strategy cannot legitimately come back blank.
            if (UntranslatableText::isBlank($translation)) {
                $rejections[] = self::reject($unit, $index, 'empty translation');
                continue;
            }

            $expectedIndexes = self::placeholderIndexes($unit->text);
            $actualIndexes = self::placeholderIndexes($translation);

            if ($expectedIndexes !== $actualIndexes) {
                $rejections[] = self::reject($unit, $index, 'placeholder mismatch', $expectedIndexes, $actualIndexes);
                continue;
            }

            $results[$index] = $translation;
            $translatedCount++;
        }

        return new TranslatedUnits($results, $rejections, count($translatableUnits), $translatedCount);
    }

    /**
     * Collects the `<cN/>` indexes a text carries, sorted so two texts compare
     * directly. A lost or invented KirbyTag placeholder means the `restore`
     * closure from `KirbyText::split()` can no longer rebuild the tag, and
     * counting alone would accept `<c0/> <c0/>` for a source holding
     * `<c0/> <c1/>`, which rebuilds tag 0 twice and drops tag 1.
     *
     * @return list<int>
     */
    private static function placeholderIndexes(string $text): array
    {
        preg_match_all(KirbyText::PLACEHOLDER_PATTERN, $text, $matches);

        $indexes = array_map(intval(...), $matches[1]);
        sort($indexes);

        return $indexes;
    }

    /**
     * @param list<int>|null $expectedIndexes
     * @param list<int>|null $actualIndexes
     */
    private static function reject(TranslationUnit $unit, int $index, string $reason, array|null $expectedIndexes = null, array|null $actualIndexes = null): TranslationRejection
    {
        self::warn($unit, $reason);
        return new TranslationRejection($index, $reason, $unit->fieldKey, $expectedIndexes, $actualIndexes);
    }

    private static function warn(TranslationUnit $unit, string $reason): void
    {
        // TODO: Next major version – back the reason strings with an enum. This
        // hook publishes them, so a consumer branches on them, yet a rename is
        // invisible to the compiler and to both test suites.
        App::instance()->trigger('content-translator.translate:warning', [
            'unit' => $unit,
            'reason' => $reason,
            'previous' => null,
        ]);
    }

    private static function resolveStrategy(): Strategy
    {
        $source = self::resolveStrategySource();

        if ($source instanceof Strategy) {
            return $source;
        }

        if ($source instanceof Closure) {
            return new CallableStrategy($source);
        }

        return match ($source) {
            'deepl' => new DeepLStrategy(),
            'ai' => class_exists(CopilotClient::class)
                ? new CopilotAIStrategy()
                : throw new LogicException('Strategy "ai" requires the kirby-copilot plugin'),
        };
    }

    /**
     * @return 'ai'|'deepl'|Closure|Strategy
     *
     * @throws LogicException When the `strategy` option holds an unknown strategy
     */
    private static function resolveStrategySource(): string|Closure|Strategy
    {
        $kirby = App::instance();
        $strategyOption = $kirby->option('johannschopplich.content-translator.strategy');

        if ($strategyOption instanceof Strategy || $strategyOption instanceof Closure) {
            return $strategyOption;
        }

        if (is_string($strategyOption)) {
            return match ($strategyOption) {
                'deepl', 'ai' => $strategyOption,
                default => throw new LogicException('Unknown strategy "' . $strategyOption . '"'),
            };
        }

        if ($strategyOption !== null) {
            throw new LogicException('Unknown strategy of type ' . get_debug_type($strategyOption) . ', pass "deepl", "ai", a Closure or a Strategy');
        }

        // TODO: Remove the `translateFn` fallback in v4 – use the `strategy` option instead.
        $translateFn = $kirby->option('johannschopplich.content-translator.translateFn');
        if (is_callable($translateFn)) {
            return Closure::fromCallable($translateFn);
        }

        return 'deepl';
    }

    private static function buildOptions(string $targetLanguage, string|null $sourceLanguage): ExecutionOptions
    {
        return new ExecutionOptions(
            targetLanguage: TranslationLanguage::fromCode($targetLanguage),
            sourceLanguage: $sourceLanguage !== null ? TranslationLanguage::fromCode($sourceLanguage) : null,
        );
    }
}
