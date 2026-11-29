"""Write SOLUTIONS.md: the reference solution of every level (data/levels.json), in English.

Each tile is shown as inline code, so that it gets a rounded box like a tile;
each line is a row of the plate.

Usage: python3 dev/docs/render_solutions.py
"""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
levels = json.loads((ROOT / "data/levels.json").read_text(encoding="utf-8"))["levels"]
texts = json.loads((ROOT / "i18n/en.json").read_text(encoding="utf-8"))["texts"]


def tile(word: str) -> str:
    """A word of the text form as tiles: a number is one tile per digit, as on the plate."""
    if word.isdigit():
        return " ".join(f"`{digit}`" for digit in word)
    return f"`{texts.get('tile.' + word, word)}`"


def goal(spec: dict) -> str:
    if spec["kind"] == "reach_colour":
        return texts["goal.reach_colour"].replace("{colour}", texts["tile." + spec["colour"]])
    return texts["goal." + spec["kind"]]


out = [
    "# Solutions",
    "",
    "One way to solve every level, as the tiles are set on the plate: one line per row.",
    "Other programs may win as well. The solutions come from `data/levels.json`.",
    "",
]
world = None
for level in levels:
    if level["world"] != world:
        world = level["world"]
        out += [f"## World {world}: {texts.get(f'world.{world}', level['world_name'])}", ""]
    out += [f"### Level {level['id']}: {texts.get('level.%d' % level['id'], level['name'])}", ""]
    goals = level["days"][0].get("goals", level["goals"])
    out += ["*" + " ".join(goal(spec) for spec in goals) + "*", ""]
    rows = []
    for line in level["solution"]:
        indent = len(line) - len(line.lstrip(" "))
        rows.append("&emsp;" * (indent // 2) + " ".join(tile(word) for word in line.split()))
    out += ["<br>\n".join(rows), ""]
    if len(level["days"]) > 1:
        out += [f"The same program wins on all {len(level['days'])} days.", ""]

(ROOT / "SOLUTIONS.md").write_text("\n".join(out), encoding="utf-8")
print("Wrote SOLUTIONS.md")
