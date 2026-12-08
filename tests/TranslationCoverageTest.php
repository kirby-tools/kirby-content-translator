<?php

declare(strict_types = 1);

use JohannSchopplich\ContentTranslator\TranslationCoverage;
use Kirby\Cms\Pages;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class TranslationCoverageTest extends TranslationCoverageTestCase
{
    #[Test]
    public function returns_full_completion_for_fully_translated_page(): void
    {
        $app = $this->appWithMixedCoverageFixture();
        $page = $app->page('fully-translated');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $modelCoverage = $coverage->modelCoverage($page);

        $this->assertSame(2, $modelCoverage['de']['translatableFieldCount']);
        $this->assertSame(2, $modelCoverage['de']['translatedFieldCount']);
        $this->assertSame(2, $modelCoverage['fr']['translatableFieldCount']);
        $this->assertSame(2, $modelCoverage['fr']['translatedFieldCount']);
    }

    #[Test]
    public function counts_only_filled_fields_for_partially_translated_page(): void
    {
        $app = $this->appWithMixedCoverageFixture();
        $page = $app->page('partially-translated');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $modelCoverage = $coverage->modelCoverage($page);

        $this->assertSame(2, $modelCoverage['de']['translatableFieldCount']);
        $this->assertSame(1, $modelCoverage['de']['translatedFieldCount']);

        $this->assertSame(2, $modelCoverage['fr']['translatableFieldCount']);
        $this->assertSame(0, $modelCoverage['fr']['translatedFieldCount']);
    }

    #[Test]
    public function reports_zero_translated_fields_for_untranslated_page(): void
    {
        $app = $this->appWithMixedCoverageFixture();
        $page = $app->page('untranslated');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $modelCoverage = $coverage->modelCoverage($page);

        $this->assertSame(2, $modelCoverage['de']['translatableFieldCount']);
        $this->assertSame(0, $modelCoverage['de']['translatedFieldCount']);
        $this->assertSame(2, $modelCoverage['fr']['translatableFieldCount']);
        $this->assertSame(0, $modelCoverage['fr']['translatedFieldCount']);
    }

    #[Test]
    public function skips_pages_without_eligible_fields(): void
    {
        $app = $this->appWithMixedCoverageFixture();
        $page = $app->page('no-fields');
        $coverage = new TranslationCoverage(new Pages([$page]));

        $this->assertSame([], $coverage->modelCoverage($page));
    }

    /** @return array<string, array{0: array<string, mixed>}> */
    public static function fieldFilters(): array
    {
        return [
            'includeFields keeps only `text`' => [['includeFields' => ['text']]],
            'excludeFields drops `tags`'      => [['excludeFields' => ['tags']]],
        ];
    }

    #[Test]
    #[DataProvider('fieldFilters')]
    public function counts_the_fields_the_options_of_the_page_blueprint_admit(array $options): void
    {
        $app = $this->appWithMixedCoverageFixture(['content-translator' => $options, 'languages' => true]);
        $page = $app->page('fully-translated');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $modelCoverage = $coverage->modelCoverage($page);

        $this->assertSame(1, $modelCoverage['de']['translatableFieldCount']);
        $this->assertSame(1, $modelCoverage['de']['translatedFieldCount']);
    }

    #[Test]
    public function excludes_default_language_from_results(): void
    {
        $app = $this->appWithMixedCoverageFixture();
        $page = $app->page('fully-translated');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $modelCoverage = $coverage->modelCoverage($page);

        $this->assertArrayNotHasKey('en', $modelCoverage);
        $this->assertArrayHasKey('de', $modelCoverage);
        $this->assertArrayHasKey('fr', $modelCoverage);
    }

    #[Test]
    public function counts_empty_blocks_field_as_untranslated(): void
    {
        $app = $this->appWithEmptyBlocksTranslationFixture();
        $page = $app->page('page');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $modelCoverage = $coverage->modelCoverage($page);

        $this->assertSame(1, $modelCoverage['de']['translatableFieldCount']);
        $this->assertSame(0, $modelCoverage['de']['translatedFieldCount']);
    }

    #[Test]
    public function skips_pages_with_empty_default_language_content(): void
    {
        $app = $this->appWithEmptyDefaultContentFixture();
        $page = $app->page('stub');
        $coverage = new TranslationCoverage(new Pages([$page]));

        $this->assertSame([], $coverage->modelCoverage($page));
        $this->assertSame([], $coverage->treeCoverage()['tree']);
    }

    #[Test]
    public function excludes_unfilled_default_fields_from_total(): void
    {
        $app = $this->appWithPartiallyFilledSourceFixture();
        $page = $app->page('partial-source');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $modelCoverage = $coverage->modelCoverage($page);

        $this->assertSame(1, $modelCoverage['de']['translatableFieldCount']);
        $this->assertSame(1, $modelCoverage['de']['translatedFieldCount']);
    }

    #[Test]
    public function caches_page_coverage_in_plugin_bucket(): void
    {
        $app = $this->appWithMixedCoverageFixture();
        $page = $app->page('fully-translated');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $coverage->modelCoverage($page);

        $this->assertNotNull($app->cache('johannschopplich.content-translator')->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'fully-translated'));
        $this->assertNull($app->cache('pages')->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'fully-translated'));
    }

    #[Test]
    public function caches_page_coverage_under_uuid_when_available(): void
    {
        $app = $this->appWithUuidPageFixture();
        $page = $app->page('home');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $coverage->modelCoverage($page);

        $cache = $app->cache('johannschopplich.content-translator');
        $this->assertNotNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'abc123'));
        $this->assertNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'home'));
    }

    #[Test]
    public function memoizes_eligible_keys_per_blueprint(): void
    {
        $app = $this->appWithMixedCoverageFixture();
        $coverage = new TranslationCoverage($app->site()->index());
        $coverage->treeCoverage();

        $memo = (new ReflectionProperty($coverage, 'eligibleKeysByBlueprint'))->getValue($coverage);

        $this->assertSame(['pages/default', 'pages/no-eligible-fields'], array_keys($memo));
    }
}
