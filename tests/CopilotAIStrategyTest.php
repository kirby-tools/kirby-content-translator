<?php

declare(strict_types = 1);

use JohannSchopplich\ContentTranslator\Translation\Exception\TranslationException;
use JohannSchopplich\ContentTranslator\Translation\ExecutionOptions;
use JohannSchopplich\ContentTranslator\Translation\Strategies\CopilotAIStrategy;
use JohannSchopplich\ContentTranslator\Translation\TranslationLanguage;
use JohannSchopplich\ContentTranslator\Translation\TranslationUnit;
use JohannSchopplich\Copilot\AI\Client;
use JohannSchopplich\Copilot\AI\ProviderName;
use JohannSchopplich\Copilot\AI\Providers\Provider;
use JohannSchopplich\Copilot\AI\Resolver;
use Kirby\Exception\AuthException;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\Attributes\Test;

#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class CopilotAIStrategyTest extends ApiRouteTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        if (!class_exists(Client::class)) {
            $this->markTestSkipped('kirby-copilot is not installed in this dev tree');
        }

        Client::reset();
    }

    /**
     * @param array<int, array<string, mixed>> $responses
     * @param list<array{messages: list<array{role: string, content: string}>, schema: array<string, mixed>}> $captured
     */
    private function client(array $responses, array &$captured = []): Client
    {
        $provider = new class ($responses, $captured) implements Provider {
            /**
             * @param list<array<string, mixed>> $responses
             */
            public function __construct(
                private array $responses,
                private array &$captured,
            ) {
            }

            public function generateObject(array $messages, array $schema): array
            {
                $this->captured[] = ['messages' => $messages, 'schema' => $schema];
                if ($this->responses === []) {
                    throw new RuntimeException('no more responses queued');
                }
                return array_shift($this->responses);
            }

            public function generateText(array $messages): string
            {
                throw new RuntimeException('generateText should not be called');
            }
        };

        return new Client(
            resolver: new Resolver(defaultProvider: ProviderName::OpenAI, providers: []),
            providerOverride: $provider,
        );
    }

    /**
     * @return array<string, string>
     */
    private static function answer(int $count): array
    {
        $keys = array_map(static fn (int $number): string => "text{$number}", range(1, $count));

        return array_fill_keys($keys, 'X');
    }

    private static function options(): ExecutionOptions
    {
        return new ExecutionOptions(
            targetLanguage: new TranslationLanguage('de', 'Deutsch'),
            sourceLanguage: new TranslationLanguage('en', 'English'),
        );
    }

    #[Test]
    public function prefers_constructor_system_prompt_over_config(): void
    {
        self::bootApp([
            'options' => [
                'johannschopplich.content-translator' => ['ai' => ['systemPrompt' => 'from config']],
            ],
        ]);

        $captured = [];
        $client = $this->client([['text1' => 'Hallo']], $captured);
        $strategy = new CopilotAIStrategy(client: $client, systemPrompt: 'from ctor');

        $strategy->execute(
            units: [new TranslationUnit('Hello', 'a')],
            options: self::options(),
        );

        $this->assertSame('from ctor', $captured[0]['messages'][0]['content']);
    }

    #[Test]
    public function overrides_default_system_prompt_with_config(): void
    {
        self::bootApp([
            'options' => [
                'johannschopplich.content-translator' => ['ai' => ['systemPrompt' => 'from config']],
            ],
        ]);

        $captured = [];
        $client = $this->client([['text1' => 'Hallo']], $captured);
        $strategy = new CopilotAIStrategy(client: $client);

        $strategy->execute(
            units: [new TranslationUnit('Hello', 'a')],
            options: self::options(),
        );

        $this->assertSame('from config', $captured[0]['messages'][0]['content']);
    }

    #[Test]
    public function applies_default_system_prompt_when_neither_constructor_nor_config_provides_one(): void
    {
        self::bootApp();

        $captured = [];
        $client = $this->client([['text1' => 'Hallo']], $captured);
        $strategy = new CopilotAIStrategy(client: $client);

        $strategy->execute(
            units: [new TranslationUnit('Hello', 'a')],
            options: self::options(),
        );

        $this->assertStringContainsString('website that runs on Kirby CMS', $captured[0]['messages'][0]['content']);
    }

    #[Test]
    public function returns_translations_in_input_order(): void
    {
        self::bootApp();
        $captured = [];
        $client = $this->client([['text1' => 'Hallo', 'text2' => 'Welt']], $captured);
        $strategy = new CopilotAIStrategy(client: $client);

        $result = $strategy->execute(
            units: [
                new TranslationUnit('Hello', 'a'),
                new TranslationUnit('World', 'b'),
            ],
            options: self::options(),
        );

        $this->assertSame(['Hallo', 'Welt'], $result);
    }

    #[Test]
    public function hands_each_text_to_the_model_under_its_own_key_with_its_field_and_both_locales(): void
    {
        self::bootApp();
        $captured = [];
        $client = $this->client([['text1' => 'Réserver', 'text2' => 'Livres']], $captured);

        (new CopilotAIStrategy(client: $client))->execute(
            units: [new TranslationUnit('Book', 'cta.button'), new TranslationUnit('Books')],
            options: new ExecutionOptions(
                targetLanguage: new TranslationLanguage('fr', 'Français', 'fr_CA.utf-8'),
                sourceLanguage: new TranslationLanguage('en', 'English'),
            ),
        );

        [$request, $texts] = explode("\n\n", $captured[0]['messages'][1]['content']);

        $this->assertStringContainsString('from English (en) to Français (fr_CA)', $request);
        $this->assertSame(
            [
                'text1' => ['field' => 'cta.button', 'text' => 'Book'],
                'text2' => ['text' => 'Books'],
            ],
            json_decode($texts, associative: true),
        );
        $this->assertSame(['text1', 'text2'], $captured[0]['schema']['required']);
    }

    #[Test]
    public function chunks_input_when_unit_count_exceeds_batch_size(): void
    {
        self::bootApp();
        $captured = [];
        $client = $this->client(
            [
                self::answer(50),
                ['text1' => 'X'],
            ],
            $captured,
        );
        $strategy = new CopilotAIStrategy(client: $client);

        $units = [];
        for ($i = 0; $i < 51; $i++) {
            $units[] = new TranslationUnit('t' . $i, 'k' . $i);
        }

        $result = $strategy->execute($units, options: self::options());

        $this->assertCount(51, $result);
        $this->assertCount(2, $captured);
    }

    #[Test]
    public function chunks_input_when_total_byte_size_exceeds_batch_limit(): void
    {
        self::bootApp();
        $captured = [];
        $client = $this->client(
            [
                ['text1' => 'A'],
                ['text1' => 'B'],
            ],
            $captured,
        );
        $strategy = new CopilotAIStrategy(client: $client);

        $largeText = str_repeat('x', 60_000);
        $result = $strategy->execute(
            units: [
                new TranslationUnit($largeText, 'a'),
                new TranslationUnit($largeText, 'b'),
            ],
            options: self::options(),
        );

        $this->assertSame(['A', 'B'], $result);
        $this->assertCount(2, $captured);
    }

    #[Test]
    public function returns_null_when_translation_is_empty(): void
    {
        self::bootApp();
        $captured = [];
        $client = $this->client([['text1' => '', 'text2' => 'Hallo']], $captured);
        $strategy = new CopilotAIStrategy(client: $client);

        $result = $strategy->execute(
            units: [
                new TranslationUnit('Hello', 'a'),
                new TranslationUnit('World', 'b'),
            ],
            options: self::options(),
        );

        $this->assertSame([null, 'Hallo'], $result);
    }

    #[Test]
    public function fires_translate_warning_hook_on_upstream_failure(): void
    {
        $warnings = [];
        self::bootApp([
            'hooks' => [
                'content-translator.translate:warning' => function ($unit, $reason, $previous) use (&$warnings) {
                    $warnings[] = [
                        'fieldKey' => $unit->fieldKey,
                        'reason' => $reason,
                        'previousMessage' => $previous?->getMessage(),
                    ];
                },
            ],
        ]);

        $captured = [];
        $client = $this->client([self::answer(50)], $captured);
        $strategy = new CopilotAIStrategy(client: $client);

        $units = [];
        for ($i = 0; $i < 51; $i++) {
            $units[] = new TranslationUnit('t' . $i, 'k' . $i);
        }

        $strategy->execute($units, options: self::options());

        $this->assertCount(1, $warnings);
        $this->assertSame('k50', $warnings[0]['fieldKey']);
        $this->assertNotEmpty($warnings[0]['previousMessage']);
    }

    #[Test]
    public function throws_auth_exception_when_provider_lacks_api_key(): void
    {
        self::bootApp([
            'options' => [
                'johannschopplich.copilot' => ['provider' => 'openai'],
            ],
        ]);

        $strategy = new CopilotAIStrategy(client: new Client());

        $this->expectException(AuthException::class);
        $this->expectExceptionMessage('Missing API key in "johannschopplich.copilot.providers.openai.apiKey"');

        $strategy->execute(
            units: [new TranslationUnit('Hello', 'a')],
            options: self::options(),
        );
    }

    #[Test]
    public function fires_translate_warning_hook_with_a_missing_translation_for_the_text_an_answer_lacks(): void
    {
        $warnings = [];
        self::bootApp([
            'hooks' => [
                'content-translator.translate:warning' => function ($unit, $reason) use (&$warnings) {
                    $warnings[$unit->fieldKey] = $reason;
                },
            ],
        ]);

        $strategy = new CopilotAIStrategy(client: $this->client([['text2' => 'Welt']]));

        $result = $strategy->execute(
            units: [new TranslationUnit('Hello', 'a'), new TranslationUnit('World', 'b')],
            options: self::options(),
        );

        $this->assertSame([null, 'Welt'], $result);
        $this->assertSame(['a' => 'missing translation'], $warnings);
    }

    #[Test]
    public function throws_empty_translation_as_message_when_every_translation_is_blank(): void
    {
        self::bootApp();
        $client = $this->client([['text1' => '', 'text2' => '']]);
        $strategy = new CopilotAIStrategy(client: $client);

        $this->expectException(TranslationException::class);
        $this->expectExceptionMessageMatches('/^empty translation$/');

        $strategy->execute(
            units: [new TranslationUnit('A', 'a'), new TranslationUnit('B', 'b')],
            options: self::options(),
        );
    }

    #[Test]
    public function returns_null_for_failed_units_when_others_succeed(): void
    {
        self::bootApp();
        $captured = [];
        $client = $this->client([self::answer(50)], $captured);
        $strategy = new CopilotAIStrategy(client: $client);

        $units = [];
        for ($i = 0; $i < 51; $i++) {
            $units[] = new TranslationUnit('t' . $i, 'k' . $i);
        }

        $result = $strategy->execute($units, options: self::options());

        $firstChunk = array_slice($result, 0, 50);
        $secondChunk = array_slice($result, 50);

        $this->assertSame(array_fill(0, 50, 'X'), $firstChunk);
        $this->assertSame([null], $secondChunk);
    }
}
