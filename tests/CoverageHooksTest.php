<?php

declare(strict_types = 1);

use JohannSchopplich\ContentTranslator\TranslationCoverage;
use Kirby\Cms\App;
use Kirby\Cms\Pages;
use Kirby\Filesystem\F;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class CoverageHooksTest extends ApiRouteTestCase
{
    private function appWithHomePage(): App
    {
        return self::bootApp([
            'languages' => [
                ['code' => 'en', 'name' => 'English', 'default' => true],
                ['code' => 'de', 'name' => 'Deutsch'],
            ],
            'blueprints' => [
                'pages/default' => [
                    'fields' => ['text' => ['type' => 'text', 'translate' => true]],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'home',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => ['text' => 'Hello']],
                            ['code' => 'de', 'content' => ['text' => 'Hallo']],
                        ],
                    ],
                ],
            ],
        ]);
    }

    private function appWithHomePageHavingUuid(): App
    {
        return self::bootApp([
            'languages' => [
                ['code' => 'en', 'name' => 'English', 'default' => true],
                ['code' => 'de', 'name' => 'Deutsch'],
            ],
            'blueprints' => [
                'pages/default' => [
                    'fields' => ['text' => ['type' => 'text', 'translate' => true]],
                ],
            ],
            'site' => [
                'children' => [
                    [
                        'slug' => 'home',
                        'template' => 'default',
                        'translations' => [
                            ['code' => 'en', 'content' => [
                                'uuid' => 'abc123',
                                'text' => 'Hello',
                            ]],
                            ['code' => 'de', 'content' => ['text' => 'Hallo']],
                        ],
                    ],
                ],
            ],
        ]);
    }

    #[Test]
    public function clears_page_coverage_on_page_update(): void
    {
        $app = $this->appWithHomePage();
        $page = $app->page('home');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $coverage->modelCoverage($page);

        $cache = $app->cache('johannschopplich.content-translator');
        $this->assertNotNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'home'));

        $page->update(['text' => 'Updated'], 'en');

        $this->assertNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'home'));
        $this->assertNull($cache->get(TranslationCoverage::TREE_INDEX_CACHE_KEY));
    }

    #[Test]
    public function clears_file_coverage_on_file_update(): void
    {
        F::write(self::indexRoot() . '/content/home/cover.jpg', '');
        $app = self::bootApp([
            'languages' => [
                ['code' => 'en', 'name' => 'English', 'default' => true],
                ['code' => 'de', 'name' => 'Deutsch'],
            ],
            'blueprints' => [
                'files/default' => ['fields' => ['text' => ['type' => 'text', 'translate' => true]]],
            ],
        ]);
        $file = $app->file('home/cover.jpg');
        $coverage = new TranslationCoverage($app->site()->index());
        $coverage->modelCoverage($file);
        $coverage->treeCoverage();

        $cache = $app->cache('johannschopplich.content-translator');
        $this->assertNotNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'home/cover.jpg'));

        $file->update(['text' => 'Updated'], 'en');

        $this->assertNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'home/cover.jpg'));
        $this->assertNull($cache->get(TranslationCoverage::TREE_INDEX_CACHE_KEY));
    }

    #[Test]
    public function keeps_page_coverage_on_page_render(): void
    {
        $app = $this->appWithHomePage();
        $page = $app->page('home');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $coverage->modelCoverage($page);

        $cache = $app->cache('johannschopplich.content-translator');
        $this->assertNotNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'home'));

        $app->trigger('page.render:after', [
            'contentType' => 'html',
            'data' => [],
            'page' => $page,
            'html' => '',
        ]);

        $this->assertNotNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'home'));
    }

    #[Test]
    public function clears_uuid_keyed_coverage_on_page_update(): void
    {
        $app = $this->appWithHomePageHavingUuid();
        $page = $app->page('home');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $coverage->modelCoverage($page);

        $cache = $app->cache('johannschopplich.content-translator');
        $this->assertNotNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'abc123'));

        $page->update(['text' => 'Updated'], 'en');

        $this->assertNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'abc123'));
    }

    #[Test]
    public function clears_legacy_id_keyed_coverage_on_page_update(): void
    {
        $app = $this->appWithHomePageHavingUuid();
        $page = $app->page('home');
        $cache = $app->cache('johannschopplich.content-translator');
        $cache->set(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'home', ['legacy']);

        $page->update(['text' => 'Updated'], 'en');

        $this->assertNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'home'));
    }

    #[Test]
    public function flushes_plugin_cache_on_language_change(): void
    {
        $app = $this->appWithHomePage();
        $page = $app->page('home');
        $coverage = new TranslationCoverage(new Pages([$page]));
        $coverage->modelCoverage($page);

        $cache = $app->cache('johannschopplich.content-translator');
        $this->assertNotNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'home'));

        $app->trigger('language.create:after', ['language' => $app->language('de')]);

        $this->assertNull($cache->get(TranslationCoverage::MODEL_COVERAGE_CACHE_PREFIX . 'home'));
    }
}
