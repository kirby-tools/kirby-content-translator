<?php

declare(strict_types = 1);

namespace JohannSchopplich\ContentTranslator;

use Closure;
use Kirby\Cms\App;
use Kirby\Cms\File;
use Kirby\Cms\Language;
use Kirby\Cms\Page;
use Kirby\Cms\Pages;
use Kirby\Cms\User;
use Kirby\Content\Content;
use Kirby\Exception\LogicException;
use Kirby\Uuid\ModelUuid;

final class TranslationCoverage
{
    private const TREE_INDEX_TTL_MINUTES = 5;

    public const TREE_INDEX_CACHE_KEY = 'treeIndex.2';

    public const MODEL_COVERAGE_CACHE_PREFIX = 'coverage.3.';

    private readonly App $kirby;

    /** @var array<string, TranslatorConfig> */
    private array $configByBlueprint = [];

    /** @var array<string, list<string>> */
    private array $eligibleKeysByBlueprint = [];

    /**
     * @param Pages|Closure(): Pages $pages A closure defers building the pages until the tree index is rebuilt
     * @throws LogicException When called on a single-language Kirby installation
     */
    public function __construct(
        private readonly Pages|Closure $pages
    ) {
        $this->kirby = App::instance();

        if (!$this->kirby->multilang()) {
            throw new LogicException(
                message: 'TranslationCoverage requires a multi-language Kirby installation.',
            );
        }
    }

    public function treeCoverage(): array
    {
        $treeIndex = $this->treeIndex();

        return [
            'languages' => $treeIndex['languages'],
            'tree' => $this->treeChildren(null, $this->listableIndex($treeIndex)),
        ];
    }

    /**
     * Returns the children of `$parentId`, or of the site, that are incomplete
     * or lead to an incomplete page.
     *
     * @return array<int, array{id: string, label: string, icon: string|null, link: string, hasChildren: bool, incompleteDescendantCount: int, missingLanguages: array<int, array{code: string, name: string}>}>
     */
    public function treeChildren(string|null $parentId, array|null $listableIndex = null): array
    {
        $listableIndex ??= $this->listableIndex($this->treeIndex());

        $children = $parentId === null
            ? $this->kirby->site()->children()
            : $this->kirby->page($parentId)?->children();

        if ($children === null) {
            return [];
        }

        $entries = [];

        foreach ($children as $child) {
            $childId = $child->id();

            if (!isset($listableIndex['visibleIds'][$childId])) {
                continue;
            }

            $entries[] = [
                'id' => $childId,
                'label' => $child->title()->value(),
                'icon' => $child->blueprint()->icon(),
                'link' => $child->panel()->url(true),
                'hasChildren' => $this->hasVisibleChildren($child, $listableIndex),
                'incompleteDescendantCount' => $listableIndex['descendantCounts'][$childId] ?? 0,
                'missingLanguages' => $listableIndex['missingLanguages'][$childId] ?? [],
            ];
        }

        return $entries;
    }

    /**
     * @return array<string, array{translatableFieldCount: int, translatedFieldCount: int}>
     */
    public function modelCoverage(Page|File $model): array
    {
        return $this->kirby->cache('johannschopplich.content-translator')->getOrSet(
            self::MODEL_COVERAGE_CACHE_PREFIX . self::cacheKey($model),
            function () use ($model): array {
                $defaultLanguage = $this->kirby->defaultLanguage();
                $sourceFilledFields = $this->sourceFilledFields($model, $defaultLanguage);

                if ($sourceFilledFields === []) {
                    return [];
                }

                $translatableFieldCount = count($sourceFilledFields);
                $coverage = [];

                foreach ($this->kirby->languages() as $language) {
                    if ($language->code() === $defaultLanguage->code()) {
                        continue;
                    }

                    $coverage[$language->code()] = $this->languageCoverage(
                        $model,
                        $language,
                        $sourceFilledFields,
                        $translatableFieldCount
                    );
                }

                return $coverage;
            }
        );
    }

    /**
     * Lists, per secondary language, the fields its coverage counts as
     * missing, read past the cache.
     *
     * @return list<array{language: string, fields: list<string>, isTitleMissing: bool, isSlugMissing: bool}>
     */
    public function modelMissingFields(Page|File $model): array
    {
        $defaultLanguage = $this->kirby->defaultLanguage();
        $sourceFilledFields = $this->sourceFilledFields($model, $defaultLanguage);
        $missingFieldsByLanguage = [];

        if ($sourceFilledFields === []) {
            return $missingFieldsByLanguage;
        }

        foreach ($this->kirby->languages() as $language) {
            if ($language->code() === $defaultLanguage->code()) {
                continue;
            }

            $content = $this->rawContent($model, $language);
            $missingFields = $this->emptyKeys($content, $sourceFilledFields);

            if ($missingFields === []) {
                continue;
            }

            $missingFieldsByLanguage[] = [
                'language' => $language->code(),
                'fields' => $missingFields,
                'isTitleMissing' => $content?->get('title')->isEmpty() ?? true,
                'isSlugMissing' => $content?->get('slug')->isEmpty() ?? true,
            ];
        }

        return $missingFieldsByLanguage;
    }

    /**
     * @return list<array{model: Page|File, missingFields: list<array{language: string, fields: list<string>, isTitleMissing: bool, isSlugMissing: bool}>}>
     */
    public function incompleteCascade(Page $host): array
    {
        $incompleteCascade = [];

        foreach ($this->cascade($host) as $path => $model) {
            if (!Cascade::isAvailable($path)) {
                continue;
            }

            $missingFields = $this->modelMissingFields($model);

            if ($missingFields !== []) {
                $incompleteCascade[] = ['model' => $model, 'missingFields' => $missingFields];
            }
        }

        return $incompleteCascade;
    }

    public static function cacheKey(Page|File $model): string
    {
        return ModelUuid::retrieveId($model) ?? $model->id();
    }

    /**
     * @return array{languages: list<array{code: string, name: string, incompletePageCount: int, percentage: int}>, incompleteIds: array<string, array{missingLanguageCodes: list<string>, cascade: array<string, list<string>>}>}
     */
    private function treeIndex(): array
    {
        return $this->kirby->cache('johannschopplich.content-translator')->getOrSet(
            self::TREE_INDEX_CACHE_KEY,
            function (): array {
                $defaultLanguage = $this->kirby->defaultLanguage();
                $languages = [];
                $translatableFieldCounts = [];
                $translatedFieldCounts = [];
                $incompleteIds = [];

                foreach ($this->kirby->languages() as $language) {
                    if ($language->code() === $defaultLanguage->code()) {
                        continue;
                    }

                    $languages[$language->code()] = [
                        'code' => $language->code(),
                        'name' => $language->name(),
                        'incompletePageCount' => 0,
                    ];
                }

                foreach ($this->hosts() as ['host' => $host, 'cascade' => $cascade]) {
                    $missingLanguageCodesByPath = [];

                    foreach (['' => $host, ...$cascade] as $path => $model) {
                        foreach ($this->modelCoverage($model) as $languageCode => $coverage) {
                            if (!isset($languages[$languageCode])) {
                                continue;
                            }

                            $translatableFieldCounts[$languageCode] = ($translatableFieldCounts[$languageCode] ?? 0) + $coverage['translatableFieldCount'];
                            $translatedFieldCounts[$languageCode] = ($translatedFieldCounts[$languageCode] ?? 0) + $coverage['translatedFieldCount'];

                            if ($coverage['translatedFieldCount'] < $coverage['translatableFieldCount']) {
                                $missingLanguageCodesByPath[$path][] = $languageCode;
                            }
                        }
                    }

                    if ($missingLanguageCodesByPath === []) {
                        continue;
                    }

                    foreach (array_unique(array_merge(...array_values($missingLanguageCodesByPath))) as $languageCode) {
                        $languages[$languageCode]['incompletePageCount']++;
                    }

                    $incompleteIds[$host->id()] = [
                        'missingLanguageCodes' => $missingLanguageCodesByPath[''] ?? [],
                        'cascade' => array_diff_key($missingLanguageCodesByPath, ['' => true]),
                    ];
                }

                foreach ($languages as $languageCode => &$languageEntry) {
                    $translatableFieldCount = $translatableFieldCounts[$languageCode] ?? 0;
                    $languageEntry['percentage'] = $translatableFieldCount > 0
                        ? intdiv(($translatedFieldCounts[$languageCode] ?? 0) * 100, $translatableFieldCount)
                        : 100;
                }

                return [
                    'languages' => array_values($languages),
                    'incompleteIds' => $incompleteIds,
                ];
            },
            self::TREE_INDEX_TTL_MINUTES,
        );
    }

    /**
     * Groups the pages into hosts with their cascade, so every model counts
     * once. A model belongs to the first host that names it, and a page that is
     * already a host stays one.
     *
     * @return list<array{host: Page, cascade: array<string, Page|File>}>
     */
    private function hosts(): array
    {
        $pages = $this->pages instanceof Closure ? ($this->pages)() : $this->pages;
        $cascadeByHostPath = [];
        $hostPathByModelPath = [];

        foreach ($pages as $page) {
            $path = BatchTranslation::path($page);

            if (isset($hostPathByModelPath[$path]) || $this->config($page)->cascade === []) {
                continue;
            }

            $cascadeByHostPath[$path] = [];

            foreach ($this->cascade($page) as $modelPath => $model) {
                if (isset($cascadeByHostPath[$modelPath]) || isset($hostPathByModelPath[$modelPath])) {
                    continue;
                }

                $hostPathByModelPath[$modelPath] = $path;
                $cascadeByHostPath[$path][$modelPath] = $model;
            }
        }

        $hosts = [];

        foreach ($pages as $page) {
            $path = BatchTranslation::path($page);

            if (!isset($hostPathByModelPath[$path])) {
                $hosts[] = ['host' => $page, 'cascade' => $cascadeByHostPath[$path] ?? []];
            }
        }

        return $hosts;
    }

    /**
     * Narrows the tree index, which is cached across users, to the incomplete
     * pages the current user may list and the ancestors leading to them. A page
     * counts only when it and every ancestor are listable, like in the Panel's
     * page tree.
     *
     * @return array{missingLanguages: array<string, list<array{code: string, name: string}>>, visibleIds: array<string, true>, descendantCounts: array<string, int>}
     */
    private function listableIndex(array $treeIndex): array
    {
        $isListableById = [];
        $missingLanguages = [];
        $visibleIds = [];
        $descendantCounts = [];

        foreach ($treeIndex['incompleteIds'] as $id => $entry) {
            $pathIds = [];
            $path = '';

            foreach (explode('/', $id) as $part) {
                $path = $path === '' ? $part : $path . '/' . $part;
                $isListableById[$path] ??= $this->kirby->page($path)?->isListable() === true;

                if (!$isListableById[$path]) {
                    continue 2;
                }

                $pathIds[] = $path;
            }

            $missingLanguageCodes = $entry['missingLanguageCodes'];

            foreach ($entry['cascade'] as $modelPath => $modelLanguageCodes) {
                if (Cascade::isAvailable($modelPath)) {
                    $missingLanguageCodes = [...$missingLanguageCodes, ...$modelLanguageCodes];
                }
            }

            if ($missingLanguageCodes === []) {
                continue;
            }

            $missingLanguages[$id] = array_values(array_filter(
                array_map(
                    static fn (array $language): array => ['code' => $language['code'], 'name' => $language['name']],
                    $treeIndex['languages']
                ),
                static fn (array $language): bool => in_array($language['code'], $missingLanguageCodes, true)
            ));
            $visibleIds[$id] = true;
            array_pop($pathIds);

            foreach ($pathIds as $ancestorId) {
                $visibleIds[$ancestorId] = true;
                $descendantCounts[$ancestorId] = ($descendantCounts[$ancestorId] ?? 0) + 1;
            }
        }

        return [
            'missingLanguages' => $missingLanguages,
            'visibleIds' => $visibleIds,
            'descendantCounts' => $descendantCounts,
        ];
    }

    /**
     * Leaves out the files of users: their Panel path depends on who is logged
     * in, which the tree index cached for all users cannot hold.
     *
     * @return array<string, Page|File>
     */
    private function cascade(Page $host): array
    {
        return array_filter(
            Cascade::namedModels($host),
            static fn (Page|File $model): bool => !$model->parent() instanceof User
        );
    }

    private function hasVisibleChildren(Page $page, array $listableIndex): bool
    {
        foreach ($page->children() as $child) {
            if (isset($listableIndex['visibleIds'][$child->id()])) {
                return true;
            }
        }

        return false;
    }

    /**
     * Limits the denominator to fields the default language fills, so stub pages
     * without source data don't get flagged as untranslated.
     *
     * @return array<string>
     */
    private function sourceFilledFields(Page|File $model, Language $defaultLanguage): array
    {
        $defaultContent = $this->rawContent($model, $defaultLanguage);

        if ($defaultContent === null) {
            return [];
        }

        $sourceFilledFields = [];

        foreach ($this->eligibleKeys($model) as $key) {
            if ($defaultContent->get($key)->isNotEmpty()) {
                $sourceFilledFields[] = $key;
            }
        }

        return $sourceFilledFields;
    }

    /**
     * @return list<string>
     */
    private function eligibleKeys(Page|File $model): array
    {
        return $this->eligibleKeysByBlueprint[$model->blueprint()->name()]
            ??= $this->resolveEligibleKeys($model);
    }

    /**
     * @return list<string>
     */
    private function resolveEligibleKeys(Page|File $model): array
    {
        $config = $this->config($model);
        $keys = [];

        foreach (TranslatorConfig::modelFields($model) as $key => $props) {
            if ($config->isEligibleField($key, $props)) {
                $keys[] = $key;
            }
        }

        return $keys;
    }

    private function config(Page|File $model): TranslatorConfig
    {
        return $this->configByBlueprint[$model->blueprint()->name()]
            ??= TranslatorConfig::forModel($model);
    }

    /**
     * @return array{translatableFieldCount: int, translatedFieldCount: int}
     */
    private function languageCoverage(
        Page|File $model,
        Language $language,
        array $sourceFilledFields,
        int $translatableFieldCount
    ): array {
        $missingFields = $this->emptyKeys($this->rawContent($model, $language), $sourceFilledFields);

        return [
            'translatableFieldCount' => $translatableFieldCount,
            'translatedFieldCount' => $translatableFieldCount - count($missingFields)
        ];
    }

    /**
     * Reads a language's content _without_ default-language fallback, or
     * nothing when the language has no content of its own.
     */
    private function rawContent(Page|File $model, Language $language): Content|null
    {
        $fields = $model->version()->read($language);

        return $fields === null
            ? null
            : new Content(parent: $model, data: $fields, normalize: false);
    }

    /**
     * @param list<string> $keys
     * @return list<string>
     */
    private function emptyKeys(Content|null $content, array $keys): array
    {
        if ($content === null) {
            return $keys;
        }

        return array_values(array_filter(
            $keys,
            fn (string $key): bool => $content->get($key)->isEmpty()
        ));
    }
}
