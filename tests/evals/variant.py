"""Writes a copy of `src/` whose prompt and user message an arm replaces: variant.py <name> <prompt file> <payload>."""
import re, shutil, sys
from pathlib import Path

ROOT = Path(__file__).parent.parent.parent
name, prompt, payload = sys.argv[1:]
copy = ROOT / "tests/tmp/evals/src" / name
shutil.rmtree(copy, ignore_errors=True)
shutil.copytree(ROOT / "src", copy)

if prompt != "-":
    php = copy / "classes/ContentTranslator/Translation/Strategies/CopilotAIStrategy.php"
    text = "\n".join(" " * 8 + line if line else "" for line in Path(prompt).read_text().strip().split("\n"))
    php.write_text(re.sub(r"(<<<'PROMPT'\n)[\s\S]*?(\n {8}PROMPT;)", lambda m: m[1] + text + m[2], php.read_text()))

PAYLOADS = {
    "-": None,
    "locale": ("texts", "{ sourceLanguage: describe(sourceLanguage), targetLanguage: describe(targetLanguage), texts: units.map(({ unit }) => unit.text) }", "Translate each string in the `texts` array"),
    "objects": ("texts", "{ sourceLanguage: describe(sourceLanguage), targetLanguage: describe(targetLanguage), texts: units.map(({ unit }) => ({ field: unit.fieldKey, text: unit.text })) }", "Translate the `text` of each entry in the `texts` array"),
    "parallel": ("texts", "{ sourceLanguage: describe(sourceLanguage), targetLanguage: describe(targetLanguage), fields: units.map(({ unit }) => unit.fieldKey), texts: units.map(({ unit }) => unit.text) }", "Translate each string in the `texts` array"),
    "keyed": None,
}[payload] if payload != "-" else None
if PAYLOADS:
    _, body, lead = PAYLOADS
    ts = copy / "panel/translation/strategies/ai.ts"
    source = ts.read_text()
    source = re.sub(r"buildTranslationPrompt\(\s*chunk\.map\(\(\{ unit \}\) => unit\.text\),", "buildTranslationPrompt(chunk,", source)
    source = re.sub(
        r"function buildTranslationPrompt[\s\S]*?\n}\n",
        lambda m: f"""function describe(language: any) {{
  if (!language) return 'the source language'
  const locale = String(Object.values(language.locale ?? {{}})[0] ?? language.code).replace(/[.@].*$/, '')
  return `${{language.name}} (${{locale}})`
}}

function buildTranslationPrompt(units: any[], {{ sourceLanguage, targetLanguage }}: any) {{
  const payload = JSON.stringify({body})
  return `{lead.replace('`', chr(92) + '`')} from ${{describe(sourceLanguage)}} to ${{describe(targetLanguage)}}.\\n\\n${{payload}}`
}}
""",
        source,
    )
    ts.write_text(source)

if payload == "keyed":
    ts = copy / "panel/translation/strategies/ai.ts"
    source = ts.read_text()
    source = re.sub(
        r"const schema = z\.strictObject\(\{[\s\S]*?\n        \}\)\n",
        "const schema = z.strictObject(Object.fromEntries(chunk.map((_, i) => [`text${i + 1}`, z.string()])))\n",
        source,
    )
    source = re.sub(r"chunk\.map\(\(\{ unit \}\) => unit\.text\),", "chunk,", source)
    source = source.replace("result?.translations?.[i]", "(result as any)?.[`text${i + 1}`]")
    source = re.sub(
        r"function buildTranslationPrompt[\s\S]*?\n}\n",
        lambda m: """function describe(language: any) {
  if (!language) return 'the source language'
  const locale = String(Object.values(language.locale ?? {})[0] ?? language.code).replace(/[.@].*$/, '')
  return `${language.name} (${locale})`
}

function buildTranslationPrompt(units: any[], { sourceLanguage, targetLanguage }: any) {
  const texts = Object.fromEntries(units.map(({ unit }, i) => [`text${i + 1}`, { field: unit.fieldKey, text: unit.text }]))
  return `Translate each \\`text\\` from ${describe(sourceLanguage)} to ${describe(targetLanguage)}. \\`field\\` names the field it comes from.\\n\\n${JSON.stringify(texts)}`
}
""",
        source,
    )
    ts.write_text(source)
