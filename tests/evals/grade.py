# /// script
# requires-python = ">=3.11"
# dependencies = ["anthropic>=1"]
# ///
"""Grades the translations of `run.ts`: the structure by code, the language by a judge.

    uv run tests/evals/grade.py baseline candidate --model claude-sonnet-5-5

The judge sees one document at a time and not which run it comes from. It lists
errors and names how each unit addresses the reader. Grades are kept next to
the translations, so a second call only judges what is new.
"""

import argparse
import asyncio
import collections
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).parent.parent.parent
OUT = ROOT / "tests/tmp/evals"
sys.path.insert(0, str(ROOT.parent / "kirby-copilot/tests/evals"))
from lib import Budget, api_client  # noqa: E402

JUDGE = "claude-opus-5-5"
WEIGHT = {"minor": 1, "major": 5, "critical": 10}
SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["errors", "address"],
    "properties": {
        "errors": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["unit", "category", "severity", "note"],
                "properties": {
                    "unit": {"type": "integer"},
                    "category": {"enum": ["accuracy", "wrong sense", "untranslated", "should stay verbatim", "terminology consistency", "fluency", "style", "locale convention", "regional variant", "followed an instruction"]},
                    "severity": {"enum": ["minor", "major", "critical"]},
                    "note": {"type": "string"},
                },
            },
        },
        "address": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["unit", "form"],
                "properties": {"unit": {"type": "integer"}, "form": {"enum": ["formal", "informal"]}},
            },
        },
    },
}
PROMPT = """You review website translations as a senior translator who is a native speaker of the target language.

Site: {brief}
Translated from {source} into {target} (locale {locale}).

The units below are fields of the site's pages, in page order. `key` names the field, `source` is the original, `translation` what would go live. Markup, placeholders, and URLs are checked elsewhere; judge the language.

List every error a careful reviewer would send back, with the unit's number:
- minor: noticeable, but the reader understands and isn't put off
- major: wrong or confusing meaning, a wrong sense of an ambiguous word for its field, the wrong regional variant, or text left untranslated that should not be
- critical: would embarrass or harm the site owner
Equally good alternatives to your own wording are no error. Don't list the same slip of one unit twice. Don't list the choice of address (formal or informal) as an error.

In `address`, list every unit whose translation addresses the reader in a grammatically marked way – pronoun, possessive, verb form, or imperative – as `formal` or `informal` (German Sie/du or ihr, French vous/tu, Spanish usted/tú). Leave out infinitives, unmarked units, and quotes that speak to someone else. A plural "you" to a family or a group that goes with the informal singular counts as informal. Leave the list empty for a language without the distinction in common use.

<units>
{units}
</units>"""

ADDRESS = {"de", "fr", "es", "pl", "it", "nl"}


def structure(source, text):
    """Returns what a translation broke that code can tell."""
    if text is None:
        return ["missing"]
    broken = []

    def same(name, pattern, normalize=lambda found: found):
        if normalize(re.findall(pattern, source)) != normalize(re.findall(pattern, text)):
            broken.append(name)

    tag = r"</?[a-zA-Z][^>]*>"
    if not re.search(r"^```", source):
        strip = lambda found: [re.sub(r'\s(title|alt|aria-label)="[^"]*"', r' \1', item) for item in found]  # noqa: E731
        same("html", tag, strip)
    same("placeholder", r"<c\d+\s*/>|\{\{.*?\}\}|\{\w+\}|%s|(?<!\w):(?:date|name)\b|\[\[.*?\]\]|\[\^\d\]", sorted)
    same("url", r"https?://[^\s\"<)]+|mailto:[^\s\"<]+|/@/\w+/[\w.-]+|/assets/[\w./-]+", sorted)
    same("code", r"<code>.*?</code>|(?<!`)`[^`\n$]+`(?!`)", sorted)
    same("markdown", r"(?m)^(?:#{1,6} |[-*] |\d+\. |> |\||```|\*\*\*$)", list)
    same("lines", r"\n", len)
    same("separator", r" \| ", len)
    if source[: len(source) - len(source.lstrip())] != text[: len(text) - len(text.lstrip())] or source[len(source.rstrip()) :] != text[len(text.rstrip()) :]:
        broken.append("whitespace")
    entities = set(re.findall(r"&(?:lt|gt|amp|quot|#\d+);", text)) - set(re.findall(r"&(?:lt|gt|amp|quot|#\d+);", source))
    if entities or ("\\/" in text and "\\/" not in source) or ("\\n" in text and "\\n" not in source):
        broken.append("escape")
    if "<" not in source and re.search(tag, text):
        broken.append("added html")
    return broken


async def judge(client, budget, doc, row):
    units = [unit for run in doc["runs"] for unit in run]
    target = next(item for item in doc["targets"] if item["locale"]["LC_ALL"].startswith(row["target"]))
    listing = "\n".join(
        json.dumps({"unit": index, "key": key, "source": source, "translation": row["texts"][index]}, ensure_ascii=False) for index, (key, source) in enumerate(units)
    )
    message = await client.messages.create(
        model=JUDGE,
        max_tokens=32000,
        output_config={"effort": "medium", "format": {"type": "json_schema", "schema": SCHEMA}},
        messages=[{"role": "user", "content": PROMPT.format(brief=doc["brief"], source=doc["source"]["name"], target=target["name"], locale=row["target"], units=listing)}],
    )
    budget.add(JUDGE, message.usage, "translator-judge")
    return json.loads(next(block.text for block in message.content if block.type == "text"))


async def grade(names, model, only):
    corpus = json.loads((OUT / "corpus.json").read_text())
    budget, client = Budget(400), api_client()
    limit = asyncio.Semaphore(12)
    report = {}
    for name in names:
        path = OUT / name / f"{model}.jsonl"
        grades_path = OUT / name / f"{model}.grades.json"
        grades = json.loads(grades_path.read_text()) if grades_path.exists() else {}
        rows = [json.loads(line) for line in path.read_text().splitlines()]

        async def one(row):
            key = f"{row['doc']}/{row['target']}/{row['rep']}"
            if key not in grades and (not only or row["doc"] in only):
                async with limit:
                    grades[key] = await judge(client, budget, corpus[row["doc"]], row)

        results = await asyncio.gather(*(one(row) for row in rows), return_exceptions=True)
        for error in results:
            if isinstance(error, Exception):
                print("judge failed:", repr(error)[:200])
        grades_path.write_text(json.dumps(grades, ensure_ascii=False, indent=1))
        report[name] = (rows, grades)
    return corpus, report, budget


def summarize(corpus, report, verbose):
    for name, (rows, grades) in report.items():
        by_doc = collections.defaultdict(lambda: collections.defaultdict(list))
        notes = collections.defaultdict(list)
        for row in rows:
            doc = corpus[row["doc"]]
            units = [unit for run in doc["runs"] for unit in run]
            group = f"{row['doc']}→{row['target']}"
            broken = [(index, item) for index, (_, source) in enumerate(units) for item in structure(source, row["texts"][index])]
            by_doc[group]["structure"].append(len(broken) + len(row["rejections"]))
            for index, item in broken:
                notes[group].append(f"[{item}] {units[index][1][:70]!r} → {str(row['texts'][index])[:110]!r}")
            for rejection in row["rejections"]:
                notes[group].append(f"[rejected] {rejection}")
            grade = grades.get(f"{row['doc']}/{row['target']}/{row['rep']}")
            if not grade:
                continue
            by_doc[group]["penalty"].append(sum(WEIGHT[error["severity"]] for error in grade["errors"]))
            by_doc[group]["major"].append(sum(error["severity"] != "minor" for error in grade["errors"]))
            for error in grade["errors"]:
                if error["severity"] != "minor" or verbose > 1:
                    notes[group].append(f"({error['severity']}, {error['category']}) {units[error['unit']][1][:60]!r} → {str(row['texts'][error['unit']])[:70]!r}: {error['note'][:160]}")
            if row["target"][:2] in ADDRESS and grade["address"]:
                forms = collections.Counter(item["form"] for item in grade["address"])
                wanted = doc.get("address") or forms.most_common(1)[0][0]
                by_doc[group]["off-address"].append(sum(count for form, count in forms.items() if form != wanted))
                by_doc[group]["address"].append(f"{forms['informal']}i/{forms['formal']}f")
        print(f"\n=== {name}")
        totals = collections.Counter()
        for group, values in by_doc.items():
            mean = {key: sum(items) / len(items) for key, items in values.items() if key != "address"}
            totals.update(mean)
            print(f"{group:20} structure {mean.get('structure', 0):5.2f}  penalty {mean.get('penalty', 0):6.2f}  major {mean.get('major', 0):5.2f}  off-address {mean.get('off-address', 0):5.2f}  {' '.join(values['address'])}")
            if verbose:
                for note, count in collections.Counter(notes[group]).most_common():
                    print(f"    {count}× {note}")
        print(f"{'SUM':20} structure {totals['structure']:5.2f}  penalty {totals['penalty']:6.2f}  major {totals['major']:5.2f}  off-address {totals['off-address']:5.2f}")


parser = argparse.ArgumentParser()
parser.add_argument("names", nargs="+")
parser.add_argument("--model", default="claude-sonnet-5-5")
parser.add_argument("--docs")
parser.add_argument("-v", "--verbose", action="count", default=0)
args = parser.parse_args()
corpus, report, budget = asyncio.run(grade(args.names, args.model, args.docs and args.docs.split(",")))
summarize(corpus, report, args.verbose)
print(f"${budget.spent:.2f} in all")
