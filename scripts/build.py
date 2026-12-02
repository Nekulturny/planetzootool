#!/usr/bin/env python3
"""Build dist/zoopedia-finder.html and index.html: src/template.html with all data embedded.

Merges data/animals.json (Zoopedia), data/wiki.json (wikily.gg release groups and
ecosystems) and data/career_tiers.json into one DATA object, and replaces the
/*__DATA__*/ placeholder in the template with it.

Writes the same page twice (rule spec §8a):
  dist/zoopedia-finder.html  for the claude.ai artifact, whose host adds <html><head><body>
  index.html                 a complete document for GitHub Pages and for opening from disk

Usage: python3 scripts/build.py
"""
import json
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent

# CR-002: the document the claude.ai host would otherwise supply, for index.html
STANDALONE_HEAD = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
                   '<meta name="viewport" content="width=device-width, initial-scale=1">\n</head>\n<body>\n')
STANDALONE_TAIL = "\n</body>\n</html>\n"


def load(rel):
    return json.loads((ROOT / rel).read_text(encoding="utf-8"))


def norm(name):
    """Match species across sources despite punctuation differences (Thomson's / Thomsons, Galápagos)."""
    return re.sub(r"[^a-z]", "", name.lower().replace("á", "a"))


def provisional_rel(a):
    """CR-003: release data built from the official Zoopedia for a species wikily does not cover yet
    (rule spec §1a). Marked src=zoopedia so the page can say it is provisional."""
    w = a["wild"]
    reqs = []
    if w["eco"]:
        reqs.append(["Ecosystems Required", ("Either " if len(w["eco"]) > 1 else "") + " or ".join(w["eco"])])
    reqs += [["Species Roles Required", role] for role in w["needs"]]
    return {"rl": None, "g": [[g, g, ""] for g in w["groups"]], "r": reqs, "f": a["roles"], "src": "zoopedia"}


def main():
    D = load("data/animals.json")
    W = load("data/wiki.json")
    CT = load("data/career_tiers.json")
    PROV = load("data/provisional.json")  # CR-003: {"Species name": "why and since when"}

    wiki_by_name = {norm(v["n"]): v for v in W["sp"].values()}
    problems = []
    for a in D["animals"]:
        v = wiki_by_name.get(norm(a["n"]))
        listed = a["n"] in PROV
        # rel: release-to-the-wild data from wikily.gg (null when the species has no release groups)
        a["rel"] = {"rl": v["rl"], "g": v["g"], "r": v["r"], "f": v["f"]} if v else None
        if not v and a["wild"]["reserves"]:
            if listed:
                a["rel"] = provisional_rel(a)
            else:
                problems.append(f"no wikily release data for reserve species: {a['n']}")
        if a["n"] not in CT and not listed:
            problems.append(f"no Career tier for: {a['n']}")
        if listed and (v or not a["wild"]["reserves"]) and a["n"] in CT:
            problems.append(f"{a['n']} now has its wikily data and a Career tier: remove it from data/provisional.json")
        # ct: Career accreditation tier (1-4), null for a provisional species. a['tier'] is the Zoopedia's 0-based Franchise tier.
        a["ct"] = CT.get(a["n"])
    stray = sorted(set(PROV) - {a["n"] for a in D["animals"]})
    if stray:
        problems.append(f"data/provisional.json names species not in the Zoopedia data: {stray}")
    unmatched = [v["n"] for v in W["sp"].values() if not any(norm(a["n"]) == norm(v["n"]) for a in D["animals"])]
    if unmatched:
        problems.append(f"wikily species not in the Zoopedia data: {unmatched}")

    D["eco"] = {
        slug: {"n": e["n"], "biome": e["biome"], "terrain": e["terrain"], "also": e["also"],
               "o": [o for o in e["o"] if len(o) == 2], "ro": e["ro"]}
        for slug, e in W["eco"].items()
    }
    if problems:
        raise SystemExit("Build stopped:\n  " + "\n  ".join(problems))

    data = json.dumps(D, ensure_ascii=False, separators=(",", ":"))
    assert "</script" not in data, "data would break out of the inline <script>"
    template = (ROOT / "src/template.html").read_text(encoding="utf-8")
    assert template.count("/*__DATA__*/") == 1, "template must contain exactly one /*__DATA__*/ placeholder"

    page = template.replace("/*__DATA__*/", data)
    out = ROOT / "dist/zoopedia-finder.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(page, encoding="utf-8")
    print(f"wrote {out.relative_to(ROOT)} ({out.stat().st_size:,} bytes, {len(D['animals'])} species)")
    site = ROOT / "index.html"
    site.write_text(STANDALONE_HEAD + page + STANDALONE_TAIL, encoding="utf-8")
    print(f"wrote {site.relative_to(ROOT)} ({site.stat().st_size:,} bytes, standalone page)")


if __name__ == "__main__":
    main()
