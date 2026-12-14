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
}
