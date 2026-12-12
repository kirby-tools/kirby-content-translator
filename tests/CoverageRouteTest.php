<?php

declare(strict_types = 1);

use Kirby\Cms\App;
use Kirby\Cms\Pages;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class CoverageRouteTest extends TranslationCoverageTestCase
{
    /**
     * @param array<string, mixed> $props
     */
    private function coverage(array $props): array|null
    {
        $app = $this->appWithNestedPagesFixture()->clone($props);
        $app->impersonate('kirby');

        return $this->callRoute($app, '__content-translator__/coverage');
    }

    #[Test]
    public function counts_only_the_pages_of_the_coverage_pages_option(): void
    {
        $response = $this->coverage([
            'options' => [
                self::PLUGIN_OPTION_KEY => [
                    'coverage' => [
                        'pages' => static fn (): Pages => new Pages([App::instance()->page('parent')])
                    ]
                ]
            ]
        ]);

        // The site's index would list `parent` for its incomplete child.
        $this->assertSame([], $response['tree']);
    }

    #[Test]
    public function resolves_the_coverage_pages_option_only_while_the_tree_index_is_cold(): void
    {
        $callCount = 0;
        $app = $this->appWithNestedPagesFixture()->clone([
            'options' => [
                self::PLUGIN_OPTION_KEY => [
                    'coverage' => [
                        'pages' => static function () use (&$callCount): Pages {
                            $callCount++;

                            return App::instance()->site()->index();
                        }
                    ]
                ]
            ]
        ]);
        $app->impersonate('kirby');

        $this->callRoute($app, '__content-translator__/coverage');
        $this->callRoute($app, '__content-translator__/coverage');

        $this->assertSame(1, $callCount);
    }

    #[Test]
    public function returns_the_incomplete_children_of_the_parent_parameter(): void
    {
        $response = $this->coverage(['request' => ['query' => ['parent' => 'parent']]]);

        $this->assertSame(['parent/child'], array_column($response['children'], 'id'));
    }
}
