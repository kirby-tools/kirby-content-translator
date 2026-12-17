/* eslint-disable antfu/no-top-level-await, no-console */
/**
 * Translates the corpus through the Panel's own `translateUnits()` and
 * `AIStrategy`, with Copilot's way of calling a model behind it.
 *
 *     ../kirby-copilot/node_modules/.bin/jiti tests/evals/run.ts --name baseline --model claude-sonnet-5-5 --reps 3
 *
 * `--src` takes the prompt and the strategy from another copy of `src/`.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { createJiti } from 'jiti'
import { docs as tuned } from './corpus'
import { heldOut } from './held-out'

const docs = { ...tuned, ...heldOut }

const ROOT = resolve(import.meta.dirname, '../..')
const COPILOT = resolve(ROOT, '../kirby-copilot')
const OUT = join(ROOT, 'tests/tmp/evals')
const LEDGER = join(COPILOT, 'tests/tmp/evals/ledger.jsonl')
const PRICES: Record<string, [number, number]> = {
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-sonnet-5-5': [2, 10],
  'claude-opus-5-5': [4, 20],
}

const { values: args } = parseArgs({
  options: {
    name: { type: 'string', default: 'baseline' },
    model: { type: 'string', default: 'claude-sonnet-5-5' },
    reps: { type: 'string', default: '3' },
    src: { type: 'string', default: join(ROOT, 'src') },
    docs: { type: 'string' },
    targets: { type: 'string' },
    // `native` leaves Claude's own response format in place, as the PHP client uses it.
    format: { type: 'string', default: 'tool' },
    // Another install of the AI SDK than Copilot's.
    sdk: { type: 'string', default: COPILOT },
    budget: { type: 'string', default: '300' },
  },
})

const copilot = createJiti(join(args.sdk!, 'package.json'), { interopDefault: true })
const { Output, streamText, wrapLanguageModel } = (await copilot.import('ai')) as any
const { jsonToolMiddleware } = (await copilot.import(
  join(COPILOT, 'src/panel/utils/json-tool.ts'),
)) as any

const env = readFileSync(join(COPILOT, '.env'), 'utf8')
const keyOf = (name: string) =>
  process.env[name] ?? env.match(new RegExp(`^${name}=["']?([^"'\\n]+)`, 'm'))?.[1]
const [provider, modelId] = args.model!.includes(':')
  ? (args.model!.split(':') as [string, string])
  : ['anthropic', args.model!]

async function createModel() {
  switch (provider) {
    case 'openai': {
      const { createOpenAI } = (await copilot.import('@ai-sdk/openai')) as any
      return { model: createOpenAI({ apiKey: keyOf('OPENAI_API_KEY') }).languageModel(modelId) }
    }
    case 'google': {
      const { createGoogle } = (await copilot.import('@ai-sdk/google')) as any
      return { model: createGoogle({ apiKey: keyOf('GOOGLE_API_KEY') }).languageModel(modelId) }
    }
    case 'mistral': {
      const { createMistral } = (await copilot.import('@ai-sdk/mistral')) as any
      return {
        model: createMistral({ apiKey: keyOf('MISTRAL_API_KEY') }).languageModel(modelId),
        providerOptions: { mistral: { strictJsonSchema: true } },
      }
    }
    default: {
      const { createAnthropic } = (await copilot.import('@ai-sdk/anthropic')) as any
      return {
        model:
          args.format === 'native'
            ? createAnthropic({ apiKey: keyOf('ANTHROPIC_API_KEY') }).languageModel(modelId)
            : wrapLanguageModel({
                model: createAnthropic({ apiKey: keyOf('ANTHROPIC_API_KEY') }).languageModel(modelId),
                middleware: jsonToolMiddleware,
              }),
      }
    }
  }
}
const model = await createModel()

let spent = existsSync(LEDGER)
  ? readFileSync(LEDGER, 'utf8')
      .trim()
      .split('\n')
      .reduce((sum, line) => sum + JSON.parse(line).cost, 0)
  : 0
const before = spent

;(globalThis as any).window = {
  // `v3` reads Vue 2.7 from the window.
  Vue: {},
  panel: {
    plugins: {
      thirdParty: {
        copilot: {
          // `v3` refuses a Copilot without one.
          apiVersion: 2,
          async streamText({ userPrompt, systemPrompt, outputSchema }: any) {
            let failure: unknown
            const result = streamText({
              ...model,
              reasoning: 'medium',
              instructions: systemPrompt,
              prompt: userPrompt,
              output: Output.object({ schema: outputSchema }),
              maxRetries: 6,
              onError: ({ error }: any) => {
                failure ??= error
              },
            })
            const output = Promise.resolve(result.output).catch(async (error: any) => {
              appendFileSync(
                join(OUT, args.name!, 'unparsed.jsonl'),
                `${JSON.stringify({ model: modelId, error: String(failure ?? error), text: error.text, finish: error.finishReason, cause: String(error.cause?.message ?? ''), userPrompt: userPrompt.slice(0, 300) })}\n`,
              )
              throw failure ?? error
            })
            output.catch(() => {})
            const usage: any = await Promise.resolve(result.totalUsage).catch(() => undefined)
            const [input, out] = PRICES[modelId] ?? [0, 0]
            const cost =
              ((usage?.inputTokens ?? 0) * input + (usage?.outputTokens ?? 0) * out) / 1e6
            spent += cost
            appendFileSync(
              LEDGER,
              `${JSON.stringify({ label: `translator:${args.name}`, model: modelId, cost })}\n`,
            )
            return { output }
          },
        },
      },
    },
  },
}

const src = resolve(args.src!)
const jiti = createJiti(join(ROOT, 'package.json'), { interopDefault: true })
const { AIStrategy } = (await jiti.import(join(src, 'panel/translation/strategies/ai.ts'))) as any
const { translateUnits } = (await jiti.import(join(src, 'panel/translation/dispatch.ts'))) as any
const php = readFileSync(
  join(src, 'classes/ContentTranslator/Translation/Strategies/CopilotAIStrategy.php'),
  'utf8',
)
const systemPrompt = php
  .match(/<<<'PROMPT'\n([\s\S]*?)\n {8}PROMPT;/)![1]!
  .replaceAll(/^ {8}/gm, '')

const only = (args.docs ?? Object.keys(tuned).join(',')).split(',')
const onlyTargets = args.targets?.split(',')
const file = join(OUT, args.name!, `${modelId}.jsonl`)
// A second call adds only the repetitions that are missing.
const done = new Set(
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
        .map((row) => `${row.doc}/${row.target}/${row.rep}`)
    : [],
)
const queue = Object.entries(docs)
  .filter(([name]) => only.includes(name))
  .flatMap(([name, doc]) =>
    doc.targets
      .filter((target) => !onlyTargets || onlyTargets.includes(target.code))
      .flatMap((target) =>
        Array.from({ length: Number(args.reps) }, (_, rep) => ({ name, doc, target, rep, attempt: 0 })),
      ),
  )
  .filter(
    ({ name, target, rep }) => !done.has(`${name}/${target.locale!.LC_ALL!.slice(0, 5)}/${rep}`),
  )

mkdirSync(join(OUT, args.name!), { recursive: true })
writeFileSync(join(OUT, 'corpus.json'), JSON.stringify(docs))
await Promise.all(
  Array.from({ length: 10 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (spent > Number(args.budget)) return
      const { name, doc, target, rep } = next
      const rows = await Promise.all(
        doc.runs.map(async (run) => {
          const units = run.map(([fieldKey, text]) => ({ fieldKey, text }))
          try {
            return await translateUnits(units, new AIStrategy({ systemPrompt }), {
              sourceLanguage: doc.source,
              targetLanguage: target,
            })
          } catch (error) {
            return { texts: units.map(() => null), rejections: [{ reason: String(error).slice(0, 200) }] }
          }
        }),
      )
      if (rows.some((row: any) => row.rejections.some((item: any) => /successful response|Cannot connect|overloaded/i.test(item.reason)))) {
        if ((next.attempt = (next.attempt ?? 0) + 1) < 4) queue.push(next)
        else console.log('gave up', name, target.code, rep, JSON.stringify(rows).slice(0, 200))
        continue
      }
      appendFileSync(
        file,
        `${JSON.stringify({ doc: name, target: target.locale!.LC_ALL!.slice(0, 5), rep, texts: rows.flatMap((row: any) => row.texts), rejections: rows.flatMap((row: any) => row.rejections) })}\n`,
      )
    }
  }),
)
console.log(`${args.name} · ${modelId}: $${(spent - before).toFixed(2)}, $${spent.toFixed(2)} in all`)
