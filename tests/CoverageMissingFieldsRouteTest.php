<?php

declare(strict_types = 1);

use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class CoverageMissingFieldsRouteTest extends TranslationCoverageTestCase
{
    private function missingFields(string $id): array
    {
        $app = $this->appWithMixedCoverageFixture();
        $app = $app->clone(['request' => ['query' => ['id' => $id]]]);
        $app->impersonate('kirby');

        return $this->callRoute($app, '__content-translator__/coverage-missing-fields');
    }

    #[Test]
    public function lists_the_source_filled_fields_each_missing_language_leaves_empty(): void
    {
        $response = $this->missingFields('partially-translated');

        $this->assertSame('pages/partially-translated', $response['path']);
        $this->assertSame(
            [
                ['language' => 'de', 'fields' => ['tags'], 'isTitleMissing' => false, 'isSlugMissing' => false],
                ['language' => 'fr', 'fields' => ['text', 'tags'], 'isTitleMissing' => false, 'isSlugMissing' => true],
            ],
            $response['missingFields']
        );
    }

    #[Test]
    public function marks_the_title_missing_in_a_language_without_content(): void
    {
        $this->assertSame(
            [
                ['language' => 'de', 'fields' => ['text', 'tags'], 'isTitleMissing' => true, 'isSlugMissing' => true],
                ['language' => 'fr', 'fields' => ['text', 'tags'], 'isTitleMissing' => true, 'isSlugMissing' => true],
            ],
            $this->missingFields('untranslated')['missingFields']
        );
    }

    #[Test]
    public function lists_no_language_for_a_complete_page(): void
    {
        $this->assertSame([], $this->missingFields('fully-translated')['missingFields']);
    }
}
