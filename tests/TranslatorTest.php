<?php

declare(strict_types = 1);

use JohannSchopplich\ContentTranslator\Translation\ExecutionOptions;
use JohannSchopplich\ContentTranslator\Translation\Strategy;
use JohannSchopplich\ContentTranslator\Translation\TranslationRejectionReason;
use JohannSchopplich\ContentTranslator\Translation\TranslationUnit;
use JohannSchopplich\ContentTranslator\Translator;
use Kirby\Cms\App;
use Kirby\Content\LockedContentException;
use Kirby\Data\Json;
use Kirby\Data\Yaml;
use Kirby\Exception\LogicException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\Attributes\TestWith;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class TranslatorTest extends ApiRouteTestCase
{
    use ContractFixture;

    private static function threeLanguages(): array
    {
        return [
            ['code' => 'en', 'name' => 'English', 'default' => true],
            ['code' => 'de', 'name' => 'Deutsch'],
            ['code' => 'fr', 'name' => 'Français'],
        ];
    }

    private static function fakeStrategy(): \Closure
    {
        return function (string $text, string $toLanguageCode, string|null $fromLanguageCode = null): string {
            $prefix = $fromLanguageCode !== null ? "[$toLanguageCode:$fromLanguageCode]" : "[$toLanguageCode]";
            return "$prefix$text";
        };
    }

    private static function pluginOptions(\Closure|null $strategy = null): array
    {
        return [
            'debug' => true,
            'johannschopplich.content-translator' => [
                'strategy' => $strategy ?? self::fakeStrategy(),
            ],
        ];
    }

    private static function recordingStrategy(): Strategy
    {
        return new class () implements Strategy {
            /** @var list<list<string>> */
            public array $calls = [];

            public function execute(array $units, ExecutionOptions $options): array
            {
                $texts = array_map(static fn (TranslationUnit $unit): string => $unit->text, $units);
                $this->calls[] = $texts;

                return array_map(static fn (string $text): string => '[de]' . $text, $texts);
            }
        };
    }

    private static function mangledPlaceholderStrategy(): Strategy
    {
        return new class () implements Strategy {
            public function execute(array $units, ExecutionOptions $options): array
            {
                return array_map(
                    static fn (TranslationUnit $unit): string => preg_replace('!<c\d+/>\s*!', '', '[de]' . $unit->text),
                    $units,
                );
            }
        };
    }

    private static function blankTranslationStrategy(string $text = ''): Strategy
    {
        return new class ($text) implements Strategy {
            public function __construct(private string $text)
            {
            }

            public function execute(array $units, ExecutionOptions $options): array
            {
                return array_map(fn (): string => $this->text, $units);
            }
        };
    }

    private function appWithUntranslatableFieldsPage(): App
    {
        return self::bootApp([
            'languages' => self::threeLanguages(),
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'intro' => ['type' => 'text'],
                        'price' => ['type' => 'text'],
                        'website' => ['type' => 'text'],
                    ],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'untranslatable',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => [
                                'intro' => 'Hello',
                                'price' => '49.99',
                                'website' => 'https://example.com',
                            ]],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions(),
        ]);
    }

    private function appWithColleague(\Closure|null $strategy = null): App
    {
        return self::bootApp([
            'languages' => self::threeLanguages(),
            'users' => [
                ['id' => 'colleague', 'email' => 'colleague@example.com', 'role' => 'admin'],
            ],
            'blueprints' => [
                'pages/default' => [
                    'fields' => ['text' => ['type' => 'textarea']],
                ],
                'files/default' => [
                    'fields' => ['alt' => ['type' => 'text']],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'about',
                        'template' => 'default',
                        'files' => [
                            [
                                'filename' => 'cover.jpg',
                                'translations' => [
                                    ['code' => 'en', 'content' => ['alt' => 'Picture']],
                                    ['code' => 'de', 'content' => ['alt' => 'Bild']],
                                ],
                            ],
                        ],
                        'translations' => [
                            ['code' => 'en', 'content' => ['title' => 'About', 'text' => 'Welcome']],
                            ['code' => 'de', 'content' => ['title' => 'Über uns', 'text' => 'Willkommen']],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions($strategy),
        ]);
    }

    private static function colleagueEditingStrategy(): \Closure
    {
        return static function (string $text): string {
            $app = App::instance();
            $app->impersonate('colleague', fn () => $app->page('about')->version('changes')->save(['text' => 'Brouillon'], 'fr'));

            return "[de]$text";
        };
    }

    /**
     * French is a language none of the lock tests writes.
     */
    private static function editAsColleague(App $app): void
    {
        $app->impersonate('colleague', function () use ($app) {
            $app->page('about')->version('changes')->save(['text' => 'Brouillon'], 'fr');
            $app->file('about/cover.jpg')->version('changes')->save(['alt' => 'Image'], 'fr');
        });
    }

    private function appWithStrategy(): App
    {
        return self::bootApp([
            'languages' => self::threeLanguages(),
            'options' => self::pluginOptions(),
        ]);
    }

    private function appWithScalarFieldPage(): App
    {
        return self::bootApp([
            'languages' => self::threeLanguages(),
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'title' => ['type' => 'text', 'translate' => true],
                        'text' => ['type' => 'textarea', 'translate' => true],
                        'untranslatableText' => ['type' => 'text', 'translate' => false],
                        'tags' => ['type' => 'tags', 'translate' => true],
                        'list' => ['type' => 'list', 'translate' => true],
                        'writer' => ['type' => 'writer', 'translate' => true],
                    ],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'home',
                        'template' => 'default',
                        'translations' => [
                            [
                                'code' => 'en',
                                'content' => [
                                    'title' => 'Home',
                                    'text' => 'Welcome to our website',
                                    'untranslatableText' => 'Do not translate',
                                    'tags' => 'tag1, tag2',
                                    'list' => 'item1, item2',
                                    'writer' => 'Writer content',
                                ],
                            ],
                            ['code' => 'de', 'content' => []],
                        ],
                    ],
                    [
                        'slug' => 'about',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => ['title' => 'About']],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions(),
        ]);
    }

    private function appWithBlocksPage(): App
    {
        $blocks = Json::encode([
            ['type' => 'text', 'id' => '1234', 'content' => ['text' => 'Block content']],
            ['type' => 'heading', 'id' => '5678', 'content' => ['title' => 'Block heading', 'level' => 'h2']],
            ['type' => 'text', 'id' => '9999', 'isHidden' => true, 'content' => ['text' => 'Hidden block content']],
            ['type' => 'container', 'id' => 'cont1', 'content' => [
                'heading' => 'Container heading',
                'blocks' => Json::encode([
                    ['type' => 'text', 'id' => 'nested1', 'content' => ['text' => 'Nested block text']],
                ]),
            ]],
        ]);

        return self::bootApp([
            'languages' => self::threeLanguages(),
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'blocks' => [
                            'type' => 'blocks',
                            'translate' => true,
                            'fieldsets' => [
                                'text' => ['tabs' => ['content' => ['fields' => [
                                    'text' => ['type' => 'textarea', 'translate' => true],
                                ]]]],
                                'heading' => ['tabs' => ['content' => ['fields' => [
                                    'title' => ['type' => 'text', 'translate' => true],
                                    'level' => [
                                        'type' => 'select',
                                        'translate' => false,
                                        'options' => ['h1' => 'H1', 'h2' => 'H2', 'h3' => 'H3'],
                                    ],
                                ]]]],
                                'container' => ['tabs' => ['content' => ['fields' => [
                                    'heading' => ['type' => 'text', 'translate' => true],
                                    'blocks' => [
                                        'type' => 'blocks',
                                        'translate' => true,
                                        'fieldsets' => [
                                            'text' => ['tabs' => ['content' => ['fields' => [
                                                'text' => ['type' => 'text', 'translate' => true],
                                            ]]]],
                                        ],
                                    ],
                                ]]]],
                            ],
                        ],
                    ],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'home',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => ['blocks' => $blocks]],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions(),
        ]);
    }

    private function appWithNestedFieldsPage(): App
    {
        $structure = Yaml::encode([
            ['heading' => 'Section 1', 'description' => 'Description 1'],
            ['heading' => 'Section 2', 'description' => 'Description 2'],
        ]);
        $object = Yaml::encode([
            'title' => 'Object title',
            'description' => 'Object description',
        ]);
        $layout = Json::encode([
            [
                'id' => 'layout1',
                'attrs' => [],
                'columns' => [
                    [
                        'id' => 'col1',
                        'blocks' => [
                            ['type' => 'text', 'id' => 'block1', 'content' => ['text' => 'Layout block content']],
                        ],
                    ],
                ],
            ],
        ]);

        return self::bootApp([
            'languages' => self::threeLanguages(),
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'structure' => [
                            'type' => 'structure',
                            'translate' => true,
                            'fields' => [
                                'heading' => ['type' => 'text', 'translate' => true],
                                'description' => ['type' => 'textarea', 'translate' => true],
                            ],
                        ],
                        'object' => [
                            'type' => 'object',
                            'translate' => true,
                            'fields' => [
                                'title' => ['type' => 'text', 'translate' => true],
                                'description' => ['type' => 'textarea', 'translate' => true],
                            ],
                        ],
                        'layout' => [
                            'type' => 'layout',
                            'translate' => true,
                            'fieldsets' => [
                                'text' => ['tabs' => ['content' => ['fields' => [
                                    'text' => ['type' => 'textarea', 'translate' => true],
                                ]]]],
                            ],
                        ],
                    ],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'home',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => [
                                'structure' => $structure,
                                'object' => $object,
                                'layout' => $layout,
                            ]],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions(),
        ]);
    }

    /**
     * @param 'blocks'|'layout' $fieldType
     */
    private function appWithBodyPage(string $fieldType): App
    {
        return self::bootApp([
            'languages' => self::threeLanguages(),
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'body' => ['type' => $fieldType, 'translate' => true],
                        'teaser' => ['type' => 'text', 'translate' => true],
                    ],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'home',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => ['body' => 'Hello world', 'teaser' => 'Teaser']],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions(),
        ]);
    }

    private function appWithFilterableFieldsPage(): App
    {
        return self::bootApp([
            'languages' => self::threeLanguages(),
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'title' => ['type' => 'text', 'translate' => true],
                        'text' => ['type' => 'textarea', 'translate' => true],
                        'tags' => ['type' => 'tags', 'translate' => true],
                        'structure' => [
                            'type' => 'structure',
                            'translate' => true,
                            'fields' => [
                                'heading' => ['type' => 'text', 'translate' => true],
                                'description' => ['type' => 'textarea', 'translate' => true],
                            ],
                        ],
                    ],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'home',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => [
                                'title' => 'Home',
                                'text' => 'Welcome to our website',
                                'tags' => 'tag1, tag2',
                                'structure' => Yaml::encode([
                                    ['heading' => 'Section 1', 'description' => 'Description 1'],
                                ]),
                            ]],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions(),
        ]);
    }

    private function appWithKirbyTagsPage(\Closure|null $strategy = null): App
    {
        return self::bootApp([
            'languages' => self::threeLanguages(),
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'title' => ['type' => 'text', 'translate' => true],
                        'text' => ['type' => 'textarea', 'translate' => true],
                    ],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'kirbytags',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => [
                                'title' => 'KirbyTags Test',
                                'text' => 'Visit (link: https://example.com text: our website title: Click here)!',
                            ]],
                        ],
                    ],
                    [
                        'slug' => 'tag-attributes',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => [
                                'title' => 'Tag Attributes',
                                'text' => 'Photo (image: photo.jpg alt: 2024 caption: Our team)',
                            ]],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions($strategy),
            'tags' => [
                'link' => [
                    'attr' => ['text', 'title', 'class', 'rel', 'target', 'lang', 'role'],
                    'html' => fn ($tag) => '<a href="' . $tag->link . '">' . ($tag->text ?? $tag->link) . '</a>',
                ],
            ],
        ]);
    }

    /** @return array<string, array{0: string}> */
    public static function whitespaceTexts(): array
    {
        return [
            'empty string' => [''],
            'spaces only' => ['   '],
            'newline and tab only' => ["\n\t"],
        ];
    }

    #[Test]
    #[DataProvider('whitespaceTexts')]
    public function returns_whitespace_only_text_unchanged(string $text): void
    {
        $this->appWithStrategy();
        $this->assertSame($text, Translator::translateText($text, 'de'));
    }

    /** @return array<string, array{0: string|null, 1: string}> */
    public static function sourceLanguageVariants(): array
    {
        return [
            'without source language' => [null, '[de]'],
            'with source language' => ['en', '[de:en]'],
        ];
    }

    #[Test]
    #[DataProvider('sourceLanguageVariants')]
    public function translate_text_passes_source_language_to_the_strategy(string|null $sourceLanguage, string $prefix): void
    {
        $this->appWithStrategy();
        $this->assertSame("{$prefix}hello", Translator::translateText('hello', 'de', $sourceLanguage));
    }

    /** @return array<string, array{0: string}> */
    public static function pureNumericValues(): array
    {
        return [
            'integer' => ['123'],
            'decimal' => ['45.67'],
            'negative' => ['-99'],
            'scientific notation' => ['1.5e10'],
        ];
    }

    #[Test]
    #[DataProvider('pureNumericValues')]
    public function keeps_pure_numeric_values_as_untranslatable_text(string $value): void
    {
        $this->appWithStrategy();
        $this->assertSame($value, Translator::translateText($value, 'de'));
    }

    #[Test]
    public function translates_text_with_embedded_numbers(): void
    {
        $this->appWithStrategy();
        $this->assertSame('[de]Product 123', Translator::translateText('Product 123', 'de'));
    }

    /** @return array<string, array{0: string}> */
    public static function pureUrlValues(): array
    {
        return [
            'https url' => ['https://example.com'],
            'http url with query' => ['http://localhost:3000/path?query=1'],
        ];
    }

    #[Test]
    #[DataProvider('pureUrlValues')]
    public function keeps_pure_url_values_as_untranslatable_text(string $value): void
    {
        $this->appWithStrategy();
        $this->assertSame($value, Translator::translateText($value, 'de'));
    }

    #[Test]
    public function translates_text_with_embedded_url(): void
    {
        $this->appWithStrategy();
        $this->assertSame('[de]Visit https://example.com today', Translator::translateText('Visit https://example.com today', 'de'));
    }

    #[Test]
    public function copy_content_from_the_default_language_writes_the_title_and_only_the_eligible_fields(): void
    {
        $app = self::bootApp([
            'languages' => self::threeLanguages(),
            'blueprints' => [
                'pages/default' => [
                    'fields' => [
                        'text' => ['type' => 'textarea'],
                        'teaser' => ['type' => 'text'],
                    ],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'about',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => [
                                'title' => 'About',
                                'text' => 'Welcome',
                                'teaser' => 'Teaser',
                            ]],
                            ['code' => 'de', 'slug' => 'ueber-uns', 'content' => [
                                'title' => 'Über uns',
                                'text' => 'Willkommen',
                                'teaser' => 'Anreißer',
                            ]],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions(),
        ]);

        $translator = new Translator($app->page('about'), ['excludeFields' => ['teaser']]);
        $translator->copyContent('de', 'en');

        $model = $translator->model();
        $this->assertSame('ueber-uns', $model->slug('de'));
        $this->assertSame('About', $model->content('de')->get('title')->value());
        $this->assertSame('Anreißer', $model->content('de')->get('teaser')->value());
        $this->assertSame('Welcome', $model->content('de')->get('text')->value());
    }

    #[Test]
    public function copy_content_keeps_a_field_the_blueprint_view_button_excludes(): void
    {
        $app = self::bootApp([
            'languages' => self::threeLanguages(),
            'blueprints' => [
                'pages/default' => [
                    'buttons' => ['content-translator' => ['excludeFields' => ['teaser']]],
                    'fields' => [
                        'text' => ['type' => 'textarea'],
                        'teaser' => ['type' => 'text'],
                    ],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'about',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => ['title' => 'About', 'text' => 'Welcome', 'teaser' => 'Teaser']],
                            ['code' => 'de', 'content' => ['title' => 'Über uns', 'text' => 'Willkommen', 'teaser' => 'Anreißer']],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions(),
        ]);

        $translator = new Translator($app->page('about'));
        $translator->copyContent('de', 'en');

        $this->assertSame('Anreißer', $translator->model()->content('de')->get('teaser')->value());
        $this->assertSame('Welcome', $translator->model()->content('de')->get('text')->value());
    }

    #[Test]
    public function copy_content_from_non_default_language_copies_content(): void
    {
        $app = $this->appWithScalarFieldPage();
        $page = $app->page('home');

        $page = $page->update([
            'text' => 'Bienvenue sur notre site',
        ], 'fr');

        $translator = new Translator($page);
        $translator->copyContent('de', 'fr');

        $this->assertSame(
            'Bienvenue sur notre site',
            $translator->model()->content('de')->get('text')->value()
        );
    }

    #[Test]
    public function translate_content_throws_LockedContentException_while_another_user_edits_the_page(): void
    {
        $app = $this->appWithColleague();
        self::editAsColleague($app);
        $strategy = self::recordingStrategy();

        try {
            (new Translator($app->page('about')))->translateContent('de', 'de', 'en', $strategy);
            $this->fail('Expected a LockedContentException');
        } catch (LockedContentException) {
        }

        $this->assertSame([], $strategy->calls);
        $this->assertSame('Willkommen', $app->page('about')->content('de')->get('text')->value());
    }

    #[Test]
    public function translate_content_throws_LockedContentException_when_another_user_starts_editing_during_the_strategy_call(): void
    {
        $app = $this->appWithColleague();
        $strategy = new class ($app) implements Strategy {
            public function __construct(private App $app)
            {
            }

            public function execute(array $units, ExecutionOptions $options): array
            {
                $this->app->impersonate('colleague', fn () => $this->app->page('about')->version('changes')->save(['text' => 'Brouillon'], 'fr'));

                return array_map(static fn (TranslationUnit $unit): string => '[de]' . $unit->text, $units);
            }
        };

        try {
            (new Translator($app->page('about')))->translateContent('de', 'de', 'en', $strategy);
            $this->fail('Expected a LockedContentException');
        } catch (LockedContentException) {
        }

        $this->assertSame('Willkommen', $app->page('about')->content('de')->get('text')->value());
    }

    #[Test]
    public function translate_content_writes_while_the_current_user_has_unsaved_changes(): void
    {
        $app = $this->appWithColleague();
        self::editAsColleague($app);
        $app->impersonate('colleague');

        $translator = new Translator($app->page('about'));
        $translator->translateContent('de', 'de', 'en');

        $this->assertSame('[de:en]Willkommen', $translator->model()->content('de')->get('text')->value());
    }

    #[Test]
    public function copy_content_writes_while_the_current_user_has_unsaved_changes(): void
    {
        $app = $this->appWithColleague();
        self::editAsColleague($app);
        $app->impersonate('colleague');

        $translator = new Translator($app->page('about'));
        $translator->copyContent('de', 'en');

        $this->assertSame('Welcome', $translator->model()->content('de')->get('text')->value());
    }

    #[Test]
    public function copy_content_of_a_file_throws_LockedContentException_while_another_user_edits_it(): void
    {
        $app = $this->appWithColleague();
        self::editAsColleague($app);

        try {
            (new Translator($app->file('about/cover.jpg')))->copyContent('de', 'en');
            $this->fail('Expected a LockedContentException');
        } catch (LockedContentException) {
        }

        $this->assertSame('Bild', $app->file('about/cover.jpg')->content('de')->get('alt')->value());
    }

    #[Test]
    #[DataProvider('sourceLanguageVariants')]
    public function translate_content_passes_source_language_to_the_strategy(string|null $sourceLanguage, string $prefix): void
    {
        $app = $this->appWithScalarFieldPage();
        $page = $app->page('home');
        $translator = new Translator($page);
        $translator->translateContent('en', 'de', $sourceLanguage);

        $this->assertSame(
            "{$prefix}Welcome to our website",
            $translator->model()->content('en')->get('text')->value()
        );
    }

    #[Test]
    #[DataProvider('sourceLanguageVariants')]
    public function translate_title_passes_source_language_to_the_strategy(string|null $sourceLanguage, string $prefix): void
    {
        $app = $this->appWithScalarFieldPage();
        $page = $app->page('home');
        $translator = new Translator($page);
        $translator->translateTitle('en', 'de', $sourceLanguage);

        $this->assertSame("{$prefix}Home", $translator->model()->title()->value());
    }

    #[Test]
    public function translate_title_keeps_the_target_title_when_the_translation_is_rejected(): void
    {
        $titleChanges = [];
        $app = self::bootApp([
            'languages' => self::threeLanguages(),
            'hooks' => [
                'page.changeTitle:after' => function () use (&$titleChanges) {
                    $titleChanges[] = true;
                },
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'home',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => ['title' => 'Home']],
                            ['code' => 'de', 'content' => []],
                        ],
                    ],
                ],
            ],
            // A blank answer is rejected as an `empty translation`.
            'options' => self::pluginOptions(static fn (string $text): string => ' '),
        ]);

        $translator = new Translator($app->page('home'));
        $translator->translateTitle('de', 'de', 'en');

        $this->assertSame([], $titleChanges);
    }

    #[Test]
    public function translate_title_leaves_a_file_with_a_title_field_untouched(): void
    {
        $translatedTexts = [];
        $app = self::bootApp([
            'languages' => self::threeLanguages(),
            'site' => [
                'children' => [
                    [
                        'slug' => 'about',
                        'files' => [
                            [
                                'filename' => 'cover.jpg',
                                'translations' => [
                                    ['code' => 'en', 'content' => ['title' => 'Cover image']],
                                ],
                            ],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions(function (string $text) use (&$translatedTexts): string {
                $translatedTexts[] = $text;
                return "[de]$text";
            }),
        ]);

        $translator = new Translator($app->file('about/cover.jpg'));
        $translator->translateTitle('en', 'de');

        $this->assertSame([], $translatedTexts);
        $this->assertSame('Cover image', $translator->model()->content('en')->get('title')->value());
    }

    #[Test]
    public function translate_title_throws_LockedContentException_while_another_user_edits_a_different_language(): void
    {
        $app = $this->appWithColleague();
        self::editAsColleague($app);

        $this->expectException(LockedContentException::class);

        (new Translator($app->page('about')))->translateTitle('de', 'de', 'en');
    }

    #[Test]
    public function translate_title_throws_LockedContentException_when_another_user_starts_editing_during_the_strategy_call(): void
    {
        $app = $this->appWithColleague(self::colleagueEditingStrategy());

        try {
            (new Translator($app->page('about')))->translateTitle('de', 'de', 'en');
            $this->fail('Expected a LockedContentException');
        } catch (LockedContentException) {
        }

        $this->assertSame('Über uns', $app->page('about')->content('de')->get('title')->value());
    }

    #[Test]
    public function translate_slug_keeps_the_target_slug_when_the_translation_is_rejected(): void
    {
        $slugChanges = [];
        $app = self::bootApp([
            'languages' => self::threeLanguages(),
            'hooks' => [
                'page.changeSlug:after' => function () use (&$slugChanges) {
                    $slugChanges[] = true;
                },
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'about',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => ['title' => 'About']],
                            ['code' => 'de', 'content' => []],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions(static fn (string $text): string => ' '),
        ]);

        $translator = new Translator($app->page('about'));
        $translator->translateSlug('de', 'de', 'en');

        $this->assertSame([], $slugChanges);
    }

    #[Test]
    public function translate_slug_builds_the_slug_with_the_rules_of_the_language_it_writes(): void
    {
        $app = self::bootApp([
            'languages' => self::threeLanguages(),
            'site' => [
                'children' => [
                    [
                        'slug' => 'about',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => ['title' => 'About']],
                        ],
                    ],
                ],
            ],
            'options' => self::pluginOptions(static fn (string $text): string => 'Über uns'),
        ]);

        $translator = new Translator($app->page('about'));
        $translator->translateSlug('de', 'de', 'en');

        // English has no rule for `ü`, which would fall back to `uber-uns`.
        $this->assertSame('ueber-uns', $translator->model()->slug('de'));
    }

    #[Test]
    public function translate_slug_keeps_the_home_page_slug(): void
    {
        $app = $this->appWithScalarFieldPage();
        $page = $app->page('home');
        $originalSlug = $page->slug('en');
        $translator = new Translator($page);
        $translator->translateSlug('en', 'de');

        $this->assertSame($originalSlug, $translator->model()->slug('en'));
    }

    #[Test]
    public function translate_slug_translates_the_slug_of_a_regular_page(): void
    {
        $app = $this->appWithScalarFieldPage();
        $page = $app->page('about');
        $translator = new Translator($page);
        $translator->translateSlug('en', 'de');

        $this->assertSame('de-about', $translator->model()->slug('en'));
    }

    #[Test]
    public function translates_scalar_text_field_types(): void
    {
        $app = $this->appWithScalarFieldPage();
        $page = $app->page('home');
        $translator = new Translator($page);
        $translator->translateContent('en', 'de');

        $content = $translator->model()->content('en');

        $this->assertSame('[de]tag1, tag2', $content->get('tags')->value());
        $this->assertSame('[de]item1, item2', $content->get('list')->value());
        $this->assertSame('[de]Writer content', $content->get('writer')->value());
    }

    #[Test]
    public function translate_content_returns_the_counts_and_rejections(): void
    {
        $app = $this->appWithScalarFieldPage();
        $page = $app->page('home');
        $translator = new Translator($page);

        $result = $translator->translateContent('en', 'de', null, new class () implements Strategy {
            public function execute(array $units, ExecutionOptions $options): array
            {
                return array_map(
                    static fn (TranslationUnit $unit): string|null => $unit->text === 'Welcome to our website' ? null : "[de]{$unit->text}",
                    $units,
                );
            }
        });

        // The four collected units are `text`, `tags`, `list` and `writer`:
        // the title never passes through `translateContent()`, and
        // `untranslatableText` opts out via its blueprint.
        $this->assertSame(4, $result->translatableCount);
        $this->assertSame(3, $result->translatedCount);
        $this->assertCount(1, $result->rejections);
        $this->assertSame(TranslationRejectionReason::MissingTranslation, $result->rejections[0]->reason);
        $this->assertSame('text', $result->rejections[0]->fieldKey);
    }

    #[Test]
    public function translates_nested_block_content(): void
    {
        $app = $this->appWithBlocksPage();
        $page = $app->page('home');
        $translator = new Translator($page);
        $translator->translateContent('en', 'de');

        $blocks = Json::decode($translator->model()->content('en')->get('blocks')->value());

        $this->assertSame('[de]Block content', $blocks[0]['content']['text']);
        $this->assertSame('[de]Block heading', $blocks[1]['content']['title']);
        $this->assertSame('h2', $blocks[1]['content']['level']);
    }

    #[Test]
    public function translates_blocks_inside_container_blocks(): void
    {
        $app = $this->appWithBlocksPage();
        $page = $app->page('home');
        $translator = new Translator($page);
        $translator->translateContent('en', 'de');

        $blocks = Json::decode($translator->model()->content('en')->get('blocks')->value());
        $nestedBlocks = Json::decode($blocks[3]['content']['blocks']);

        $this->assertSame('[de]Container heading', $blocks[3]['content']['heading']);
        $this->assertSame('[de]Nested block text', $nestedBlocks[0]['content']['text']);
    }

    #[Test]
    public function translates_nested_field_types_through_the_model(): void
    {
        $app = $this->appWithNestedFieldsPage();
        $translator = new Translator($app->page('home'));
        $translator->translateContent('en', 'de');

        $content = $translator->model()->content('en');

        $structure = Yaml::decode($content->get('structure')->value());
        $this->assertSame('[de]Section 1', $structure[0]['heading']);
        $this->assertSame('[de]Description 1', $structure[0]['description']);
        $this->assertSame('[de]Section 2', $structure[1]['heading']);
        $this->assertSame('[de]Description 2', $structure[1]['description']);

        $object = Yaml::decode($content->get('object')->value());
        $this->assertSame('[de]Object title', $object['title']);
        $this->assertSame('[de]Object description', $object['description']);

        $layout = Json::decode($content->get('layout')->value());
        $this->assertSame('[de]Layout block content', $layout[0]['columns'][0]['blocks'][0]['content']['text']);
    }

    #[Test]
    #[TestWith(['blocks'])]
    #[TestWith(['layout'])]
    public function translate_content_throws_LogicException_for_a_field_that_holds_no_json(string $fieldType): void
    {
        $app = $this->appWithBodyPage($fieldType);
        $strategy = self::recordingStrategy();

        try {
            (new Translator($app->page('home')))->translateContent('en', 'de', null, $strategy);
            $this->fail('Expected a LogicException');
        } catch (LogicException $exception) {
            $this->assertSame('The ' . $fieldType . ' field "body" holds no JSON', $exception->getMessage());
        }

        $this->assertSame([], $strategy->calls);
        $this->assertSame('Hello world', $app->page('home')->content('en')->get('body')->value());
    }

    #[Test]
    public function respects_include_fields_filter(): void
    {
        $app = $this->appWithFilterableFieldsPage();
        $page = $app->page('home');
        $translator = new Translator($page, [
            'includeFields' => ['text'],
        ]);
        $translator->translateContent('en', 'de');

        $this->assertSame('[de]Welcome to our website', $translator->model()->content('en')->get('text')->value());
        $this->assertSame('tag1, tag2', $translator->model()->content('en')->get('tags')->value());
    }

    #[Test]
    public function does_not_check_nested_field_names_against_include_filter(): void
    {
        $app = $this->appWithFilterableFieldsPage();
        $page = $app->page('home');
        $translator = new Translator($page, [
            'includeFields' => ['structure'],
        ]);
        $translator->translateContent('en', 'de');

        $structure = Yaml::decode($translator->model()->content('en')->get('structure')->value());
        $this->assertSame('[de]Section 1', $structure[0]['heading']);
        $this->assertSame('[de]Description 1', $structure[0]['description']);

        $this->assertSame('Welcome to our website', $translator->model()->content('en')->get('text')->value());
    }

    #[Test]
    public function does_not_translate_kirby_tag_attributes_without_a_kirbyTags_option(): void
    {
        $app = $this->appWithKirbyTagsPage();
        $translator = new Translator($app->page('kirbytags'));
        $translator->translateContent('en', 'de');

        $this->assertSame(
            '[de]Visit (link: https://example.com text: our website title: Click here)!',
            $translator->model()->content('en')->get('text')->value()
        );
    }

    #[Test]
    public function translates_configured_kirby_tag_attributes(): void
    {
        $app = $this->appWithKirbyTagsPage();
        $translator = new Translator($app->page('kirbytags'), [
            'kirbyTags' => [
                'link' => ['text', 'title'],
            ],
        ]);
        $translator->translateContent('en', 'de');

        $this->assertSame(
            '[de]Visit (link: https://example.com text: [de]our website title: [de]Click here)!',
            $translator->model()->content('en')->get('text')->value()
        );
    }

    #[Test]
    public function keeps_untranslatable_kirby_tag_attributes_as_written(): void
    {
        $app = $this->appWithKirbyTagsPage();
        $translator = new Translator($app->page('tag-attributes'), [
            'kirbyTags' => [
                'image' => ['alt', 'caption'],
            ],
        ]);
        $translator->translateContent('en', 'de');

        $this->assertSame(
            '[de]Photo (image: photo.jpg alt: 2024 caption: [de]Our team)',
            $translator->model()->content('en')->get('text')->value()
        );
    }

    #[Test]
    public function translate_texts_sends_only_translatable_entries(): void
    {
        $this->appWithStrategy();
        $strategy = self::recordingStrategy();

        $result = Translator::translateTexts(['', 'Hello', '2024', 'https://example.com'], 'de', null, $strategy);

        $this->assertSame([['Hello']], $strategy->calls);
        $this->assertSame(['', '[de]Hello', '2024', 'https://example.com'], $result);
    }

    #[Test]
    public function translate_texts_calls_no_strategy_when_every_text_is_untranslatable(): void
    {
        $this->appWithStrategy();
        $strategy = self::recordingStrategy();

        $result = Translator::translateTexts(['', '2024'], 'de', null, $strategy);

        $this->assertSame([], $strategy->calls);
        $this->assertSame(['', '2024'], $result);
    }

    #[Test]
    public function leaves_untranslatable_fields_untouched_while_translating_the_rest(): void
    {
        $app = $this->appWithUntranslatableFieldsPage();
        $translator = new Translator($app->page('untranslatable'));
        $translator->translateContent('en', 'de');

        $content = $translator->model()->content('en');
        $this->assertSame('[de]Hello', $content->get('intro')->value());
        $this->assertSame('49.99', $content->get('price')->value());
        $this->assertSame('https://example.com', $content->get('website')->value());
    }

    #[Test]
    public function keeps_source_text_when_a_translation_drops_a_placeholder(): void
    {
        $this->appWithStrategy();

        $this->assertSame(
            ['Click <c0/> now', '[de]Hello'],
            Translator::translateTexts(
                ['Click <c0/> now', 'Hello'],
                'de',
                null,
                self::mangledPlaceholderStrategy(),
            ),
        );
    }

    #[Test]
    public function fires_translate_warning_hook_on_placeholder_mismatch(): void
    {
        $warnings = [];
        self::bootApp([
            'languages' => self::threeLanguages(),
            'hooks' => [
                'content-translator.translate:warning' => function ($unit, $reason, $previous) use (&$warnings) {
                    $warnings[] = [$unit->text, $reason, $previous];
                },
            ],
        ]);

        Translator::translateTexts(['Click <c0/> now'], 'de', null, self::mangledPlaceholderStrategy());

        $this->assertSame([['Click <c0/> now', TranslationRejectionReason::PlaceholderMismatch, null]], $warnings);
    }

    #[Test]
    public function fires_no_translate_warning_hook_for_a_null_translation(): void
    {
        $warnings = [];
        self::bootApp([
            'languages' => self::threeLanguages(),
            'hooks' => [
                'content-translator.translate:warning' => function ($unit, $reason, $previous) use (&$warnings) {
                    $warnings[] = [$unit->text, $reason, $previous];
                },
            ],
        ]);

        Translator::translateTexts(['Hello'], 'de', null, new class () implements Strategy {
            public function execute(array $units, ExecutionOptions $options): array
            {
                return [null];
            }
        });

        $this->assertSame([], $warnings);
    }

    #[Test]
    public function fires_translate_warning_hook_for_a_unit_the_strategy_answered_short(): void
    {
        $warnings = [];
        self::bootApp([
            'languages' => self::threeLanguages(),
            'hooks' => [
                'content-translator.translate:warning' => function ($unit, $reason, $previous) use (&$warnings) {
                    $warnings[] = [$unit->text, $reason, $previous];
                },
            ],
        ]);

        Translator::translateTexts(['Hello', 'World'], 'de', null, new class () implements Strategy {
            public function execute(array $units, ExecutionOptions $options): array
            {
                return ['Hallo'];
            }
        });

        $this->assertSame([['World', TranslationRejectionReason::MissingTranslation, null]], $warnings);
    }

    #[Test]
    public function translate_batch_reports_the_index_and_reason_of_a_unit_it_could_not_translate(): void
    {
        $this->appWithStrategy();

        $result = Translator::translateBatch(
            ['Click <c0/> now', 'Hello'],
            'de',
            null,
            self::mangledPlaceholderStrategy(),
        );

        $this->assertSame(['Click <c0/> now', '[de]Hello'], $result->texts);
        $this->assertCount(1, $result->rejections);
        $this->assertSame(0, $result->rejections[0]->index);
        $this->assertSame(TranslationRejectionReason::PlaceholderMismatch, $result->rejections[0]->reason);
    }

    #[Test]
    public function translate_batch_records_the_placeholder_indexes_of_a_mismatch(): void
    {
        $this->appWithStrategy();

        $result = Translator::translateBatch(['Read <c0/> and <c1/>'], 'de', null, new class () implements Strategy {
            public function execute(array $units, ExecutionOptions $options): array
            {
                return ['Lies <c0/>'];
            }
        });

        $this->assertSame([0, 1], $result->rejections[0]->expectedIndexes);
        $this->assertSame([0], $result->rejections[0]->actualIndexes);
    }

    #[Test]
    public function translate_batch_omits_an_untranslatable_text_from_rejections(): void
    {
        $this->appWithStrategy();

        // Never handed to the strategy, so it is untranslatable text rather than a rejection.
        $result = Translator::translateBatch(['2024'], 'de', null, self::recordingStrategy());

        $this->assertSame(['2024'], $result->texts);
        $this->assertSame([], $result->rejections);
    }

    /**
     * @return iterable<string, array{string, string|int|null, string}>
     */
    public static function rejectionCases(): iterable
    {
        foreach (self::contract()['rejectionCases'] as $case) {
            yield $case['reason'] => [$case['sourceText'], $case['translation'], $case['reason']];
        }
    }

    /**
     * Shared with `contract.test.ts` – a one-sided rename fails here first.
     */
    #[Test]
    #[DataProvider('rejectionCases')]
    public function translate_batch_names_the_rejection_reason(string $sourceText, string|int|null $translation, string $reason): void
    {
        $this->appWithStrategy();

        $result = Translator::translateBatch([$sourceText], 'de', null, new class ($translation) implements Strategy {
            public function __construct(private string|int|null $translation)
            {
            }

            public function execute(array $units, ExecutionOptions $options): array
            {
                return [$this->translation];
            }
        });

        $this->assertCount(1, $result->rejections);
        $this->assertSame($reason, $result->rejections[0]->reason->value);
    }

    #[Test]
    public function translate_batch_reports_a_unit_the_strategy_left_unanswered(): void
    {
        $this->appWithStrategy();

        $result = Translator::translateBatch(['Hello'], 'de', null, new class () implements Strategy {
            public function execute(array $units, ExecutionOptions $options): array
            {
                return [];
            }
        });

        $this->assertSame(['Hello'], $result->texts);
        $this->assertCount(1, $result->rejections);
        $this->assertSame(TranslationRejectionReason::MissingTranslation, $result->rejections[0]->reason);
    }

    #[Test]
    public function restores_the_kirby_tag_when_a_translation_pads_a_placeholder_with_a_space(): void
    {
        // The strategy pads the placeholder it was handed.
        $app = $this->appWithKirbyTagsPage(
            static fn (string $text): string => str_replace('<c0/>', '<c0 />', "[de]$text"),
        );
        $translator = new Translator($app->page('kirbytags'));
        $translator->translateContent('en', 'de');

        $this->assertSame(
            '[de]Visit (link: https://example.com text: our website title: Click here)!',
            $translator->model()->content('en')->get('text')->value()
        );
    }

    #[Test]
    public function keeps_source_text_when_a_translation_is_only_whitespace(): void
    {
        $this->appWithStrategy();

        $this->assertSame(
            ['Hello'],
            Translator::translateTexts(
                ['Hello'],
                'de',
                null,
                // A no-break space: `UntranslatableText` would drop this as a source.
                self::blankTranslationStrategy("\u{00A0} "),
            ),
        );
    }

    #[Test]
    public function fires_translate_warning_hook_on_an_empty_translation(): void
    {
        $warnings = [];
        self::bootApp([
            'languages' => self::threeLanguages(),
            'hooks' => [
                'content-translator.translate:warning' => function ($unit, $reason, $previous) use (&$warnings) {
                    $warnings[] = [$unit->text, $reason, $previous];
                },
            ],
        ]);

        Translator::translateTexts(['Hello'], 'de', null, self::blankTranslationStrategy());

        $this->assertSame([['Hello', TranslationRejectionReason::EmptyTranslation, null]], $warnings);
    }

    #[Test]
    public function keeps_source_text_when_a_strategy_returns_a_non_string(): void
    {
        $warnings = [];
        self::bootApp([
            'languages' => self::threeLanguages(),
            'hooks' => [
                'content-translator.translate:warning' => function ($unit, $reason, $previous) use (&$warnings) {
                    $warnings[] = [$unit->text, $reason, $previous];
                },
            ],
        ]);

        $strategy = new class () implements Strategy {
            public function execute(array $units, ExecutionOptions $options): array
            {
                return [123, 'Welt'];
            }
        };

        $result = Translator::translateTexts(['Hello', 'World'], 'de', null, $strategy);

        $this->assertSame(['Hello', 'Welt'], $result);
        $this->assertSame([['Hello', TranslationRejectionReason::NonStringTranslation, null]], $warnings);
    }
}
