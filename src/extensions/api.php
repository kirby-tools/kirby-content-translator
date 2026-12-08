<?php

use JohannSchopplich\ContentTranslator\BatchTranslation;
use JohannSchopplich\ContentTranslator\Cascade;
use JohannSchopplich\ContentTranslator\KirbyText;
use JohannSchopplich\ContentTranslator\Licensing;
use JohannSchopplich\ContentTranslator\PanelContext;
use JohannSchopplich\ContentTranslator\Translation\TranslationRejection;
use JohannSchopplich\ContentTranslator\TranslationCoverage;
use JohannSchopplich\ContentTranslator\Translator;
use JohannSchopplich\ContentTranslator\TranslatorConfig;
use Kirby\Cms\App;
use Kirby\Cms\Find;
use Kirby\Cms\Pages;
use Kirby\Exception\BadMethodCallException;
use KirbyTools\Utils\FieldResolver;
use KirbyTools\Utils\ModelResolver;

return [
    'routes' => fn (App $kirby) => [
        [
            'pattern' => '__content-translator__/context',
            'method' => 'GET',
            'action' => function () use ($kirby) {
                return [
                    'config' => PanelContext::config(),
                    'kirbyTagTypes' => KirbyText::tagTypes(),
                    'homePageId' => $kirby->site()->homePageId(),
                    'errorPageId' => $kirby->site()->errorPageId(),
                    'licenseStatus' => Licensing::status(),
                    'licenseDialog' => Licensing::dialog()
                ];
            }
        ],
        [
            'pattern' => '__content-translator__/model',
            'method' => 'GET',
            'action' => function () use ($kirby) {
                $id = $kirby->request()->query()->get('id');
                $model = ModelResolver::resolveFromId($id);

                return [
                    'fields' => FieldResolver::resolveModelFields($model),
                    'options' => TranslatorConfig::forModel($model)->toArray()
                ];
            }
        ],
        [
            'pattern' => '__content-translator__/translate-units',
            'method' => 'POST',
            'action' => function () use ($kirby) {
                $request = $kirby->request();
                $texts = $request->get('texts');
                $sourceLanguage = $request->get('sourceLanguage');
                $targetLanguage = $request->get('targetLanguage');

                if (!$texts || !is_array($texts)) {
                    throw new BadMethodCallException('Missing or invalid "texts" parameter');
                }

                if (!$targetLanguage) {
                    throw new BadMethodCallException('Missing "targetLanguage" parameter');
                }

                $result = Translator::translateBatch($texts, $targetLanguage, $sourceLanguage);

                return [
                    'texts' => $result->texts,
                    'rejections' => array_map(
                        static function (TranslationRejection $rejection): array {
                            $payload = [
                                'index' => $rejection->index,
                                'reason' => $rejection->reason->value
                            ];

                            // The Panel formats the detail from these, so the wire
                            // carries indexes rather than prose.
                            if ($rejection->expectedIndexes !== null) {
                                $payload['expectedIndexes'] = $rejection->expectedIndexes;
                                $payload['actualIndexes'] = $rejection->actualIndexes;
                            }

                            return $payload;
                        },
                        $result->rejections
                    )
                ];
            }
        ],
        [
            'pattern' => '__content-translator__/batch-status',
            'method' => 'GET',
            'action' => function () use ($kirby) {
                $path = (string)$kirby->request()->query()->get('path');

                return BatchTranslation::status(Find::parent($path));
            }
        ],
        [
            'pattern' => '__content-translator__/cascade',
            'method' => 'GET',
            'action' => function () use ($kirby) {
                $path = (string)$kirby->request()->query()->get('path');

                return array_map(
                    BatchTranslation::candidate(...),
                    array_values(Cascade::models(Find::parent($path)))
                );
            }
        ],
        [
            'pattern' => '__content-translator__/coverage-missing-fields',
            'method' => 'GET',
            'action' => function () use ($kirby) {
                $page = Find::page((string)$kirby->request()->query()->get('id'));
                $coverage = new TranslationCoverage(new Pages([$page]));

                return [
                    ...BatchTranslation::candidate($page),
                    'missingFields' => $coverage->modelMissingFields($page),
                    'cascade' => array_map(
                        static fn (array $entry): array => [
                            ...BatchTranslation::candidate($entry['model']),
                            'missingFields' => $entry['missingFields']
                        ],
                        $coverage->incompleteCascade($page)
                    )
                ];
            }
        ],
        [
            'pattern' => '__content-translator__/batch-write',
            'method' => 'POST',
            'action' => function () use ($kirby) {
                $request = $kirby->request();
                $path = (string)$request->get('path');
                $languageCode = $request->get('language');
                $content = $request->get('content', []);

                if (!is_string($languageCode) || $languageCode === '') {
                    throw new BadMethodCallException('Missing "language" parameter');
                }

                if (!is_array($content)) {
                    throw new BadMethodCallException('Invalid "content" parameter');
                }

                return BatchTranslation::writeLanguage(
                    model: Find::parent($path),
                    languageCode: $languageCode,
                    content: $content,
                    title: $request->get('title'),
                    slug: $request->get('slug'),
                );
            }
        ],
        [
            'pattern' => '__content-translator__/variables',
            'method' => 'GET',
            'action' => function () use ($kirby) {
                $this->validateAreaAccess('languages');

                $sourceVariables = $kirby->defaultLanguage()?->translations() ?? [];
                $languages = [];

                foreach ($kirby->languages() as $language) {
                    // Kirby refuses to save a variable that shadows one of its own strings.
                    $coreStrings = $kirby->coreI18nStrings($language->code());

                    $languages[$language->code()] = [
                        // An object even when empty or list-shaped, which JSON would turn into an array.
                        'variables' => (object)$language->translations(),
                        'reservedKeys' => array_map('strval', array_keys(array_intersect_key($sourceVariables, $coreStrings)))
                    ];
                }

                return $languages;
            }
        ],
        [
            'pattern' => '__content-translator__/coverage',
            'method' => 'GET',
            'action' => function () use ($kirby) {
                $coverageConfig = $kirby->option('johannschopplich.content-translator.coverage', true);

                if ($coverageConfig === false || $coverageConfig === []) {
                    return null;
                }

                $pagesQuery = is_array($coverageConfig) ? ($coverageConfig['pages'] ?? null) : null;
                $pages = ($pagesQuery && is_callable($pagesQuery))
                    ? $pagesQuery()
                    : $kirby->site()->index();

                $coverage = new TranslationCoverage($pages);
                $parent = $kirby->request()->get('parent');

                if ($parent !== null) {
                    return ['children' => $coverage->treeChildren($parent)];
                }

                return $coverage->treeCoverage();
            }
        ]
    ]
];
