<?php

declare(strict_types = 1);

use JohannSchopplich\ContentTranslator\TranslationCoverage;
use Kirby\Cms\App;
use Kirby\Filesystem\F;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class CascadeCoverageTest extends TranslationCoverageTestCase
{
    private const FIELDS = ['text' => ['type' => 'text', 'translate' => true]];

    protected function setUp(): void
    {
        parent::setUp();

        $this->write('company/host', ['en', 'de']);
        $this->write('shared/default', ['en', 'de']);
    }

    /**
     * @param list<string> $languages
     */
    private function write(string $path, array $languages): void
    {
        foreach ($languages as $language) {
            F::write(self::indexRoot() . "/content/$path.$language.txt", "Text: Hello\n");
        }
    }

    /**
     * @param array<string, mixed> $props
     */
    private function app(array $props = []): App
    {
        $app = self::bootApp(array_replace_recursive([
            'languages' => self::twoLanguages(),
            'blueprints' => [
                'pages/host' => [
                    'buttons' => ['content-translator' => ['cascade' => ['page.children', 'page.files']]],
                    'fields' => self::FIELDS,
                ],
                'pages/late-host' => [
                    'buttons' => ['content-translator' => ['cascade' => ['site.find("shared")', 'site.find("company")']]],
                    'fields' => self::FIELDS,
                ],
                'pages/default' => ['fields' => self::FIELDS],
                'files/default' => ['fields' => self::FIELDS],
            ],
        ], $props));

        if (isset($props['users'])) {
            // The `kirby` superuser of `bootApp()` is exempt from blueprint options.
            $app->impersonate($props['users'][0]['id']);
        }

        return $app;
    }

    /**
     * @param array<string, mixed> $props
     */
    private function treeCoverage(array $props = []): array
    {
        return (new TranslationCoverage($this->app($props)->site()->index()))->treeCoverage();
    }

    #[Test]
    public function lists_a_translated_host_for_the_language_a_cascaded_page_misses(): void
    {
        $this->write('company/hero/default', ['en']);

        $tree = $this->treeCoverage()['tree'];

        $this->assertSame(['company'], array_column($tree, 'id'));
        $this->assertSame(['de'], array_column($tree[0]['missingLanguages'], 'code'));
        $this->assertFalse($tree[0]['hasChildren']);
    }

    #[Test]
    public function counts_a_host_once_whose_cascaded_page_misses_the_same_language(): void
    {
        F::remove(self::indexRoot() . '/content/company/host.de.txt');
        $this->write('company/hero/default', ['en']);

        $this->assertSame(1, $this->treeCoverage()['languages'][0]['incompletePageCount']);
    }

    #[Test]
    public function counts_the_fields_of_a_cascaded_file(): void
    {
        F::write(self::indexRoot() . '/content/company/cover.jpg', '');
        $this->write('company/cover.jpg', ['en']);

        $coverage = $this->treeCoverage();

        // Company and shared (1/1 each) plus the cover (0/1).
        $this->assertSame(66, $coverage['languages'][0]['percentage']);
        $this->assertSame(['company'], array_column($coverage['tree'], 'id'));
    }

    #[Test]
    public function lists_the_host_in_place_of_a_cascaded_page_that_sorts_before_it(): void
    {
        F::remove(self::indexRoot() . '/content/shared/default.de.txt');
        $this->write('zebra/late-host', ['en', 'de']);

        $this->assertSame(['zebra'], array_column($this->treeCoverage()['tree'], 'id'));
    }

    #[Test]
    public function counts_a_page_two_hosts_name_once(): void
    {
        F::remove(self::indexRoot() . '/content/shared/default.de.txt');
        $this->write('zebra/late-host', ['en', 'de']);

        $coverage = $this->treeCoverage([
            'blueprints' => [
                'pages/host' => ['buttons' => ['content-translator' => ['cascade' => 'site.find("shared")']]],
            ],
        ]);

        // Company and zebra (1/1 each) plus shared (0/1).
        $this->assertSame(66, $coverage['languages'][0]['percentage']);
    }

    #[Test]
    public function keeps_a_host_listed_that_a_later_host_names(): void
    {
        F::remove(self::indexRoot() . '/content/company/host.de.txt');
        $this->write('zebra/late-host', ['en', 'de']);

        $this->assertSame(['company'], array_column($this->treeCoverage()['tree'], 'id'));
    }

    #[Test]
    public function lists_a_page_that_only_the_cascade_of_a_cascaded_page_names(): void
    {
        F::remove(self::indexRoot() . '/content/shared/default.de.txt');
        $this->write('zebra/late-host', ['en', 'de']);

        $tree = $this->treeCoverage([
            'blueprints' => [
                'pages/host' => ['buttons' => ['content-translator' => ['cascade' => 'site.find("zebra")']]],
            ],
        ])['tree'];

        $this->assertSame(['shared'], array_column($tree, 'id'));
    }

    #[Test]
    public function counts_no_file_of_a_user(): void
    {
        F::write(self::indexRoot() . '/site/accounts/editor/avatar.jpg', '');
        F::write(self::indexRoot() . '/site/accounts/editor/avatar.jpg.en.txt', "Text: Hello\n");

        $coverage = $this->treeCoverage([
            'users' => [['id' => 'editor', 'email' => 'editor@example.com', 'role' => 'admin']],
            'blueprints' => [
                'pages/host' => ['buttons' => ['content-translator' => ['cascade' => 'kirby.user("editor").files']]],
            ],
        ]);

        $this->assertSame(100, $coverage['languages'][0]['percentage']);
    }

    #[Test]
    public function hides_a_host_whose_only_incomplete_cascaded_page_the_user_may_not_update(): void
    {
        $this->write('company/hero/locked', ['en']);

        $tree = $this->treeCoverage([
            'users' => [['id' => 'editor', 'email' => 'editor@example.com', 'role' => 'admin']],
            'blueprints' => [
                'pages/locked' => ['options' => ['update' => false], 'fields' => self::FIELDS],
            ],
        ])['tree'];

        $this->assertSame([], $tree);
    }

    #[Test]
    public function coverage_missing_fields_route_returns_the_cascaded_models_that_miss_a_field(): void
    {
        $this->write('company/hero/default', ['en']);
        $this->write('company/team/default', ['en', 'de']);
        $app = $this->app()->clone(['request' => ['query' => ['id' => 'company']]]);
        $app->impersonate('kirby');

        $response = $this->callRoute($app, '__content-translator__/coverage-missing-fields');

        $this->assertSame([], $response['missingFields']);
        $this->assertSame(['pages/company+hero'], array_column($response['cascade'], 'path'));
        $this->assertSame(
            [['language' => 'de', 'fields' => ['text'], 'isTitleMissing' => true, 'isSlugMissing' => true]],
            $response['cascade'][0]['missingFields']
        );
    }

    #[Test]
    public function coverage_missing_fields_route_returns_no_file_of_a_user(): void
    {
        F::write(self::indexRoot() . '/site/accounts/editor/avatar.jpg', '');
        F::write(self::indexRoot() . '/site/accounts/editor/avatar.jpg.en.txt', "Text: Hello\n");
        $app = $this->app([
            'users' => [['id' => 'editor', 'email' => 'editor@example.com', 'role' => 'admin']],
            'blueprints' => [
                'pages/host' => ['buttons' => ['content-translator' => ['cascade' => 'kirby.user("editor").files']]],
            ],
        ])->clone(['request' => ['query' => ['id' => 'company']]]);
        $app->impersonate('kirby');

        $this->assertSame([], $this->callRoute($app, '__content-translator__/coverage-missing-fields')['cascade']);
    }
}
