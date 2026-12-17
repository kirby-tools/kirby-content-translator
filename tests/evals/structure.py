"""Counts what code can tell was broken, without a judge: structure.py <model> <arm>..."""
import ast, collections, json, re, sys
from pathlib import Path

source = (Path(__file__).parent / "grade.py").read_text()
function = next(node for node in ast.parse(source).body if isinstance(node, ast.FunctionDef) and node.name == "structure")
exec(compile(ast.Module([function], []), "grade.py", "exec"))
out = Path(__file__).parent.parent / "tmp/evals"
corpus = json.loads((out / "corpus.json").read_text())
for arm in sys.argv[2:]:
    count, runs = collections.Counter(), 0
    for line in (out / arm / f"{sys.argv[1]}.jsonl").read_text().splitlines():
        row = json.loads(line); runs += 1
        units = [unit for run in corpus[row["doc"]]["runs"] for unit in run]
        for index, (_, text) in enumerate(units):
            for item in structure(text, row["texts"][index]):
                if not re.match(r"April|12", text): count[f"{item}: {text[:40]!r}"] += 1
    print(f"\n{arm} · {runs} runs"); [print(f"  {n}× {k}") for k, n in count.most_common()]
