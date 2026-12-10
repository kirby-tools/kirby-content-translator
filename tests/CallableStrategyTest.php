<?php

declare(strict_types = 1);

use JohannSchopplich\ContentTranslator\Translation\ExecutionOptions;
use JohannSchopplich\ContentTranslator\Translation\Strategies\CallableStrategy;
use JohannSchopplich\ContentTranslator\Translation\TranslationLanguage;
use JohannSchopplich\ContentTranslator\Translation\TranslationUnit;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

final class CallableStrategyTest extends TestCase
{

    #[Test]
    public function propagates_exceptions_from_closure(): void
    {
        $strategy = new CallableStrategy(
            static fn (): string => throw new RuntimeException('upstream is down'),
        );

        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('upstream is down');

        $strategy->execute(
            units: [new TranslationUnit('hi')],
            options: new ExecutionOptions(
                targetLanguage: new TranslationLanguage(code: 'de', name: 'Deutsch'),
            ),
        );
    }
}
