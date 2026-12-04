<?php

declare(strict_types = 1);

namespace JohannSchopplich\ContentTranslator;

use Kirby\Cms\App;
use Kirby\Cms\Language;
use Kirby\Cms\Page;
use Kirby\Cms\Pages;
use Kirby\Content\Content;
use Kirby\Exception\LogicException;
use Kirby\Uuid\PageUuid;
use KirbyTools\Utils\FieldResolver;

final class TranslationCoverage
{
    private const TREE_INDEX_TTL_MINUTES = 5;

    public const PAGE_COVERAGE_CACHE_PREFIX = 'coverage.2.';

    private readonly App $kirby;
    private readonly TranslatorConfig $config;

    /** @var array<string, list<string>> Blueprint name → eligible field keys */
    private array $eligibleKeysByBlueprint = [];

    /**
     * @throws LogicException When called on a single-language Kirby installation
     */
    public function __construct(
        private readonly Pages $pages,
        array $options = []
    ) {
        $this->kirby = App::instance();

        if (!$this->kirby->multilang()) {
            throw new LogicException(
                message: 'TranslationCoverage requires a multi-language Kirby installation.',
            );
        }

        $this->config = TranslatorConfig::fromOptions($options);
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
                'missingLanguages' => $listableIndex['incompleteIds'][$childId]['missingLanguages'] ?? [],
            ];
        }

        return $entries;
    }

    /**
     * @return array<string, array{translatableFieldCount: int, translatedFieldCount: int}>
     */
    public function pageCoverage(Page $page): array
    {
        return $this->kirby->cache('johannschopplich.content-translator')->getOrSet(
            self::PAGE_COVERAGE_CACHE_PREFIX . self::cacheKey($page),
            function () use ($page): array {
                $defaultLanguage = $this->kirby->defaultLanguage();
                $sourceFilledFields = $this->sourceFilledFields($page, $defaultLanguage);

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
                        $page,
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
    public function pageMissingFields(Page $page): array
    {
        $defaultLanguage = $this->kirby->defaultLanguage();
        $sourceFilledFields = $this->sourceFilledFields($page, $defaultLanguage);
        $missingFieldsByLanguage = [];

        if ($sourceFilledFields === []) {
            return $missingFieldsByLanguage;
        }

        foreach ($this->kirby->languages() as $language) {
            if ($language->code() === $defaultLanguage->code()) {
                continue;
            }

            $content = $this->rawContent($page, $language);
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

    public static function cacheKey(Page $page): string
    {
        return PageUuid::retrieveId($page) ?? $page->id();
    }

    private function treeIndex(): array
    {
        return $this->kirby->cache('johannschopplich.content-translator')->getOrSet(
            'treeIndex',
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

                foreach ($this->pages as $page) {
                    $pageCoverage = $this->pageCoverage($page);

                    if ($pageCoverage === []) {
                        continue;
                    }

                    $missingLanguages = [];

                    foreach ($pageCoverage as $langCode => $coverage) {
                        if (!isset($languages[$langCode])) {
                            continue;
                        }

                        $translatableFieldCounts[$langCode] = ($translatableFieldCounts[$langCode] ?? 0) + $coverage['translatableFieldCount'];
                        $translatedFieldCounts[$langCode] = ($translatedFieldCounts[$langCode] ?? 0) + $coverage['translatedFieldCount'];

                        if ($coverage['translatedFieldCount'] < $coverage['translatableFieldCount']) {
                            $languages[$langCode]['incompletePageCount']++;
                            $missingLanguages[] = [
                                'code' => $langCode,
                                'name' => $languages[$langCode]['name'],
                            ];
                        }
                    }

                    if ($missingLanguages !== []) {
                        $incompleteIds[$page->id()] = [
                            'missingLanguages' => $missingLanguages,
                        ];
                    }
                }

                foreach ($languages as $langCode => &$lang) {
                    $translatableFieldCount = $translatableFieldCounts[$langCode] ?? 0;
                    $lang['percentage'] = $translatableFieldCount > 0
                        ? intdiv(($translatedFieldCounts[$langCode] ?? 0) * 100, $translatableFieldCount)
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
     * Narrows the tree index, which is cached across users, to the incomplete
     * pages the current user may list and the ancestors leading to them. A page
     * counts only when it and every ancestor are listable, like in the Panel's
     * page tree.
     *
     * @return array{incompleteIds: array<string, array{missingLanguages: array<int, array{code: string, name: string}>}>, visibleIds: array<string, true>, descendantCounts: array<string, int>}
     */
    private function listableIndex(array $treeIndex): array
    {
        $isListableById = [];
        $incompleteIds = [];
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

            $incompleteIds[$id] = $entry;
            $visibleIds[$id] = true;
            array_pop($pathIds);

            foreach ($pathIds as $ancestorId) {
                $visibleIds[$ancestorId] = true;
                $descendantCounts[$ancestorId] = ($descendantCounts[$ancestorId] ?? 0) + 1;
            }
        }

        return [
            'incompleteIds' => $incompleteIds,
            'visibleIds' => $visibleIds,
            'descendantCounts' => $descendantCounts,
        ];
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
    private function sourceFilledFields(Page $page, Language $defaultLanguage): array
    {
        $defaultContent = $this->rawContent($page, $defaultLanguage);

        if ($defaultContent === null) {
            return [];
        }

        $sourceFilledFields = [];

        foreach ($this->eligibleKeys($page) as $key) {
            if ($defaultContent->get($key)->isNotEmpty()) {
                $sourceFilledFields[] = $key;
            }
        }

        return $sourceFilledFields;
    }

    /**
     * @return list<string>
     */
    private function eligibleKeys(Page $page): array
    {
        return $this->eligibleKeysByBlueprint[$page->blueprint()->name()]
            ??= $this->resolveEligibleKeys($page);
    }

    /**
     * @return list<string>
     */
    private function resolveEligibleKeys(Page $page): array
    {
        $keys = [];

        foreach (FieldResolver::resolveModelFields($page) as $key => $props) {
            if ($this->config->isEligibleField($key, $props)) {
                $keys[] = $key;
            }
        }

        return $keys;
    }

    /**
     * @return array{translatableFieldCount: int, translatedFieldCount: int}
     */
    private function languageCoverage(
        Page $page,
        Language $language,
        array $sourceFilledFields,
        int $translatableFieldCount
    ): array {
        $missingFields = $this->emptyKeys($this->rawContent($page, $language), $sourceFilledFields);

        return [
            'translatableFieldCount' => $translatableFieldCount,
            'translatedFieldCount' => $translatableFieldCount - count($missingFields)
        ];
    }

    /**
     * Reads a language's content _without_ default-language fallback, or
     * nothing when the language has no content of its own.
     */
    private function rawContent(Page $page, Language $language): Content|null
    {
        $fields = $page->version()->read($language);

        return $fields === null
            ? null
            : new Content(parent: $page, data: $fields, normalize: false);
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
