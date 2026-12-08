<?php

declare(strict_types = 1);

use JohannSchopplich\ContentTranslator\TranslatorConfig;
use Kirby\Cms\App;
use Kirby\Filesystem\F;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class TranslatorConfigTest extends ApiRouteTestCase
{
    private const LANGUAGES = [
        ['code' => 'en', 'name' => 'English', 'default' => true],
        ['code' => 'de', 'name' => 'Deutsch']
    ];

    protected function setUp(): void
    {
        parent::setUp();

        $content = self::indexRoot() . '/content';
        F::write($content . '/about/about.en.txt', "Title: About\n");
        F::write($content . '/about/cover.jpg', '');
    }

    /**
     * @param array<string, mixed> $blueprint
     * @param array<string, mixed> $options
     */
    private function app(array $blueprint = [], array $options = []): App
    {
        return self::bootApp([
            'options' => $options,
            'languages' => self::LANGUAGES,
            'blueprints' => ['pages/about' => $blueprint]
        ]);
    }

    #[Test]
    public function forModel_falls_back_to_the_plugin_defaults_without_a_button_or_field(): void
    {
        $config = TranslatorConfig::forModel($this->app()->page('about'));

        $this->assertSame(TranslatorConfig::DEFAULT_FIELD_TYPES, $config->fieldTypes);
        $this->assertSame([true, true, false, false], [$config->import, $config->batch, $config->title, $config->slug]);
        $this->assertNull($config->importFrom);
        $this->assertNull($config->systemPrompt);
        $this->assertSame([], $config->cascade);
    }

    #[Test]
    public function forModel_reads_the_props_of_the_view_button_over_the_plugin_options(): void
    {
        $kirby = $this->app(
            ['buttons' => ['content-translator' => ['title' => false, 'excludeFields' => ['seo']], 'languages' => true]],
            [self::PLUGIN_OPTION_KEY => ['title' => true, 'slug' => true, 'excludeFields' => ['notes']]]
        );

        $config = TranslatorConfig::forModel($kirby->page('about'));

        $this->assertFalse($config->title);
        $this->assertTrue($config->slug);
        $this->assertSame(['seo'], $config->excludeFields);
    }

    #[Test]
    public function forModel_reads_the_props_key_of_the_view_button(): void
    {
        $kirby = $this->app(['buttons' => ['content-translator' => ['props' => ['slug' => true]]]]);

        $this->assertTrue(TranslatorConfig::forModel($kirby->page('about'))->slug);
    }

    #[Test]
    public function forModel_keeps_the_blueprint_excludeFields_over_a_null_in_the_given_options(): void
    {
        $kirby = $this->app(['buttons' => ['content-translator' => ['excludeFields' => ['seo']]]]);

        $config = TranslatorConfig::forModel($kirby->page('about'), ['excludeFields' => null]);

        $this->assertSame(['seo'], $config->excludeFields);
    }

    #[Test]
    public function fromOptions_lowercases_fieldTypes_excludeFields_and_the_kirbyTags_keys(): void
    {
        $this->app();

        $config = TranslatorConfig::fromOptions([
            'fieldTypes' => ['Markdown'],
            'excludeFields' => ['SEO'],
            'kirbyTags' => ['Link' => ['text']]
        ]);

        $this->assertSame(['markdown'], $config->fieldTypes);
        $this->assertSame(['seo'], $config->excludeFields);
        $this->assertSame(['link' => ['text']], $config->kirbyTags);
    }

    #[Test]
    public function fromOptions_wraps_a_single_includeFields_cascade_or_kirbyTags_attribute_in_a_list(): void
    {
        $this->app();

        $config = TranslatorConfig::fromOptions(['includeFields' => 'text', 'cascade' => 'page.files', 'kirbyTags' => ['link' => 'text']]);

        $this->assertSame(['text'], $config->includeFields);
        $this->assertSame(['page.files'], $config->cascade);
        $this->assertSame(['link' => ['text']], $config->kirbyTags);
    }

    #[Test]
    public function fromOptions_drops_a_fieldTypes_member_that_is_no_string(): void
    {
        $this->app();

        $this->assertSame(['text'], TranslatorConfig::fromOptions(['fieldTypes' => ['Text', ['blocks']]])->fieldTypes);
    }

    #[Test]
    public function fromOptions_drops_a_kirbyTags_that_is_no_map(): void
    {
        $this->app();

        $this->assertSame([], TranslatorConfig::fromOptions(['kirbyTags' => 'link'])->kirbyTags);
    }

    #[Test]
    public function fromOptions_reads_the_string_false_as_an_option_turned_off(): void
    {
        $this->app();

        $this->assertFalse(TranslatorConfig::fromOptions(['batch' => 'false'])->batch);
    }

    #[Test]
    public function forModel_prefers_the_given_options_over_those_of_the_blueprint(): void
    {
        $kirby = $this->app(['buttons' => ['content-translator' => ['excludeFields' => ['seo'], 'title' => true]]]);

        $config = TranslatorConfig::forModel($kirby->page('about'), ['excludeFields' => ['notes']]);

        $this->assertSame(['notes'], $config->excludeFields);
        $this->assertTrue($config->title);
    }

    #[Test]
    public function forModel_reads_the_props_of_the_field_without_a_view_button(): void
    {
        $kirby = $this->app(['fields' => [
            'text' => ['type' => 'text'],
            'translator' => ['type' => 'content-translator', 'batch' => false, 'systemPrompt' => "  Keep the brand names.\n"]
        ]]);

        $config = TranslatorConfig::forModel($kirby->page('about'));

        $this->assertFalse($config->batch);
        $this->assertSame('Keep the brand names.', $config->systemPrompt);
    }

    #[Test]
    public function forModel_reads_the_props_of_the_view_button_over_those_of_the_field(): void
    {
        $kirby = $this->app([
            'buttons' => ['content-translator' => ['title' => false]],
            'fields' => ['translator' => ['type' => 'content-translator', 'title' => true, 'slug' => true]]
        ]);

        $config = TranslatorConfig::forModel($kirby->page('about'));

        $this->assertFalse($config->title);
        $this->assertTrue($config->slug);
    }

    #[Test]
    public function forModel_reads_the_view_button_of_the_panel_option_for_a_blueprint_without_buttons(): void
    {
        $kirby = $this->app([], ['panel' => ['viewButtons' => ['page' => ['preview', 'content-translator' => ['slug' => true]]]]]);

        $this->assertTrue(TranslatorConfig::forModel($kirby->page('about'))->slug);
    }

    #[Test]
    public function forModel_looks_up_a_view_button_the_blueprint_names_without_props_in_the_panel_option(): void
    {
        $kirby = $this->app(
            ['buttons' => ['preview', 'content-translator']],
            ['panel' => ['viewButtons' => ['page' => ['content-translator' => ['title' => true]]]]]
        );

        $this->assertTrue(TranslatorConfig::forModel($kirby->page('about'))->title);
    }

    #[Test]
    public function forModel_reads_the_blueprint_of_a_file(): void
    {
        $kirby = self::bootApp([
            'languages' => self::LANGUAGES,
            'options' => ['panel' => ['viewButtons' => ['page' => ['content-translator' => ['title' => true]]]]],
            'blueprints' => ['files/default' => ['fields' => ['translator' => ['type' => 'content-translator', 'includeFields' => ['alt']]]]]
        ]);

        $config = TranslatorConfig::forModel($kirby->page('about')->file('cover.jpg'));

        $this->assertSame(['alt'], $config->includeFields);
        $this->assertFalse($config->title);
    }

    #[Test]
    public function toArray_keeps_the_queries_of_the_cascade_on_the_server(): void
    {
        $kirby = $this->app(['buttons' => ['content-translator' => ['cascade' => ['page.files', 'page.children']]]]);

        $options = TranslatorConfig::forModel($kirby->page('about'))->toArray();

        $this->assertTrue($options['hasCascade']);
        $this->assertArrayNotHasKey('cascade', $options);
    }
}
