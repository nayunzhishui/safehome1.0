"""Build the phrase-library JSON exclusively from its Markdown source."""

import argparse
import json
import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "content" / "phrase_library_source.md"
OUTPUT = ROOT / "content" / "phrase_library.json"
SCENES = (
    "作业拖延", "睡前冲突", "手机使用", "出门准备", "亲子沟通",
    "妈妈耗竭", "考试出分", "周日返校", "伴侣温差", "专业求助",
)


def references(text):
    marker = chr(96)
    refs = re.findall(marker + "([^" + marker + "]+)" + marker, text)
    return (
        [value for value in refs if re.fullmatch(r"[a-z][a-z0-9_]+", value)],
        [value for value in refs if re.fullmatch(r"[A-Z]+-?\d+", value)],
    )


def _scene_for_phrase(number):
    if number <= 150:
        return SCENES[(number - 1) // 25]
    if number <= 186:
        return SCENES[6 + (number - 151) // 9]
    if number <= 210:
        return "妈妈耗竭"
    if number <= 230:
        return "伴侣温差"
    return "亲子沟通"


def _scene_for_swap(number):
    if number <= 36:
        return SCENES[(number - 1) // 6]
    if number <= 48:
        return SCENES[6 + (number - 37) // 3]
    if number <= 60:
        return "妈妈耗竭"
    if number <= 70:
        return "伴侣温差"
    return "亲子沟通"


def build_library(source):
    phrases, swaps, voices, scenes, authority = [], [], [], [], []
    part, group, theme = "", "", ""
    for line in source.splitlines():
        if line.startswith("## "):
            part = line
        heading = re.match(r"### [一二三四五六七八九十]+、(.+?)（第", line)
        if heading and "第一部分" in part:
            scene = SCENES[len(scenes)]
            scenes.append({"scene": scene, "heading": heading[1], "action_tip": "", "reply_guides": []})
        if line.startswith("#### ") and "第五部分" in part:
            theme = line.removeprefix("#### ")
        group_match = re.match(r"\*\*\d+\. (.+?)\*\*", line)
        if group_match:
            group = group_match[1]
        phrase = re.match(r"(\d+)\. (.+?)（出处：(.+)）$", line)
        if phrase:
            number = int(phrase[1])
            phrase_scene = _scene_for_phrase(number)
            cards, refs = references(phrase[3])
            item = {
                "id": f"P-{number:03d}", "scene": phrase_scene, "group": group,
                "text": phrase[2], "card_ids": cards, "source_refs": refs,
            }
            if number >= 187:
                review_status = "production_approved" if number <= 250 else "pending_clinical_review"
                item.update(theme=theme, review_status=review_status)
            phrases.append(item)
        action = re.match(r"> - \*\*动作提示\*\*：(.+)", line)
        if action and "第一部分" in part:
            scenes[-1]["action_tip"] = action[1]
        reply = re.match(r"> - \*\*(.+?)\*\*\s*→\s*(.+)", line)
        if reply and "第一部分" in part:
            scenes[-1]["reply_guides"].append({"trigger": reply[1], "reply": reply[2]})
        if line.startswith("| **G-"):
            cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
            number = int(re.search(r"G-(\d+)", cells[0])[1])
            cards, refs = references(cells[-1])
            swap_scene = _scene_for_swap(number)
            item = {
                "id": f"G-{number:02d}", "scene": swap_scene, "raw_phrase": cells[1],
                "child_reaction": cells[2], "better_phrase": cells[3],
                "card_ids": cards, "source_refs": refs,
            }
            if number >= 49:
                review_status = "production_approved" if number <= 80 else "pending_clinical_review"
                item.update(reply_when_resisted=cells[4], theme=theme, review_status=review_status)
            swaps.append(item)
        voice = re.match(r"- \*\*\[原声 (\d+)\]\*\*\s+(.+?)\s+(“.+”)（背后处境：(.+?) → 对接 (.+)）$", line)
        if voice:
            number = int(voice[1])
            cards, refs = references(voice[5])
            label = "文献质性访谈提炼" if "文献质性访谈提炼" in voice[2] else "典型情境原声示例"
            voices.append({
                "id": f"V-{number:02d}", "scene": SCENES[(number - 1) // 10],
                "source_kind": "literature_qualitative" if label == "文献质性访谈提炼" else "synthetic_scene_voice",
                "source_label": label, "quote": voice[3], "context": voice[4],
                "card_ids": cards, "source_refs": refs,
            })
        if "第四部分" in part and line.startswith("| **"):
            cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
            authority.append({"topic": cells[0].strip("*"), "summary": cells[1], "source": cells[2]})
    for collection, prefix, count in ((phrases, "P", 250), (swaps, "G", 80), (voices, "V", 60)):
        width = 3 if prefix == "P" else 2
        if [item["id"] for item in collection] != [f"{prefix}-{number:0{width}d}" for number in range(1, count + 1)]:
            raise ValueError(f"{prefix}: missing, duplicate or out-of-order source entries")
    for scene in scenes:
        for key, items in (("phrase_count", phrases), ("swap_count", swaps), ("voice_count", voices)):
            scene[key] = sum(item["scene"] == scene["scene"] for item in items)
    return {
        "version": "2026.11-phrase-library-v1", "updated_at": "2026-11-30",
        "boundary_notice": "说法库与家长原声仅用于家庭日常情绪理解与亲子沟通参考，不构成心理诊断、治疗方案或危机干预；如遇现实安全风险，请优先保护安全并寻求专业帮助。",
        "voice_disclosure": "家长原声分为“文献质性访谈提炼”与“典型情境原声示例”两类，均已隐去真实身份信息，不含任何个人隐私。",
        "stats": {"scenes": len(scenes), "phrases": len(phrases), "swaps": len(swaps), "parent_voices": len(voices)},
        "scenes": scenes, "phrases": phrases, "swaps": swaps, "parent_voices": voices, "authority_refs": authority,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=SOURCE)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    rendered = json.dumps(build_library(args.source.read_text(encoding="utf-8-sig")), ensure_ascii=False, indent=2) + "\n"
    if args.check:
        if not OUTPUT.exists() or OUTPUT.read_text(encoding="utf-8") != rendered:
            print("Phrase library drift: run python -B backend/scripts/build_phrase_library.py")
            return 1
        print("Phrase library checked: 250 phrases / 80 swaps / 60 voices")
        return 0
    OUTPUT.write_text(rendered, encoding="utf-8", newline="\n")
    print("Generated content/phrase_library.json: 250 phrases / 80 swaps / 60 voices")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
