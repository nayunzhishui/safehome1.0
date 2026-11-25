"""B6 内容地图。

见 docs/11_商业化开发/开发框架.md 第 8 节。
编号格式“类型:id”。card 在 training_cards.json，course 在 courses.json，worksheet 在 assessment_worksheets.json，
video、article、story 在 content_map.json 自己的条目里。
"""

from __future__ import annotations

import os
from pathlib import Path
import re

from config import DEFAULT_CONTENT_DIR
from database import load_content_json
from services.risk_service import NEGATION_MARKERS, check_text_risk


CONTENT_MAP_FILE = "content_map.json"
STORIES_AND_CARDS_FILE = "stories_and_cards.json"
PHRASE_LIBRARY_FILE = "phrase_library.json"
POSTERS_MANIFEST_FILE = "knowledge_card_posters_manifest.json"
SCALE_EXPLAINERS_MANIFEST_FILE = "scale_explainers_manifest.json"
DIARY_TRAINING_MAP_FILE = "diary_training_map.json"
ASSESSMENT_TRAINING_MAP_FILE = "assessment_training_map.json"
FEEDBACK_RULES_FILE = "feedback_rules.json"
PERFECTIONISM_GRID_FILE = "parenting_perfectionism_grid.json"

EXPLAINER_ID_RE = re.compile(r"^SA-\d{2}$")
EXPLAINER_TITLE_PREFIX_RE = re.compile(r"^[A-Za-z]{1,4}-\d{1,3}\s*[：:]\s*")
EXPLAINER_ORIENTATION_KEYS = {
    "landscape": "landscape_16x9",
    "portrait": "portrait_9x16",
}
DEFAULT_MEDIA_ROOT = Path(r"D:\桌面\Desktop\2026.10work")

WRITING_FEEDBACK_BOUNDARY_NOTICE = (
    "以上回应基于可审计心理学支持规则生成，仅用于家庭日常自我理解与轻量陪伴练习，"
    "不构成临床心理诊断、治疗方案或危机处置。"
)
WRITING_CRISIS_BOUNDARY_NOTICE = (
    "安全优先：当出现自伤、他伤或失控伤害风险时，系统已暂停普通练习建议，请优先联系现实中的可信支持或紧急援助（12356 / 120 / 110）。"
)
EXTRA_CRISIS_HARM_KEYWORDS = (
    "控制不住想打",
    "控制不住打",
    "失控打",
    "失控伤害",
    "动手打孩子",
    "我打了孩子",
    "打孩子耳光",
    "扇孩子",
    "掐孩子",
    "想掐死",
    "伤害孩子",
    "从楼上跳下去",
    "怕自己打死",
    "控制不住伤害",
)
VAGUE_EMOTION_TOKENS = (
    "烦死了",
    "好烦",
    "很烦",
    "烦躁",
    "要崩溃",
    "好崩溃",
    "很崩溃",
    "崩溃",
    "很不好",
    "不好",
    "不开心",
    "好难受",
    "很难受",
    "难受",
    "累死了",
    "好累",
    "很累",
    "心累",
    "气死了",
    "好生气",
    "很生气",
    "生气",
    "好焦虑",
    "很焦虑",
    "焦虑",
    "郁闷",
    "难过",
    "好糟",
    "糟糕",
    "无语",
    "委屈",
    "痛苦",
    "压抑",
    "想哭",
    "不行了",
    "受不了",
    "撑不住",
    "太难了",
    "绝望",
    "烦",
    "累",
    "气",
    "糟",
)
VAGUE_FILLER_TOKENS = (
    "今天",
    "今晚",
    "最近",
    "现在",
    "此刻",
    "刚才",
    "真的",
    "特别",
    "非常",
    "超级",
    "有点儿",
    "有点",
    "感觉",
    "觉得",
    "心里",
    "整个人",
    "状态",
    "情绪",
    "心情",
    "就是",
    "一直",
    "还是",
    "我",
    "都",
    "好",
    "很",
    "太",
    "了",
    "啊",
    "呀",
    "吧",
    "呢",
    "的",
    "也",
)
SCENE_INFERENCE_KEYWORDS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("养育完美主义", ("搞砸了", "不是好妈妈", "不配做妈妈", "育儿裁判", "必须完美", "必须达标", "不能出错", "一点错都不能", "不够好", "怕别人觉得我没教好", "都要满分", "不敢放手", "完美主义")),
    ("作业拖延", ("作业", "写题", "订正", "磨蹭", "练习册", "拖拉", "写不完")),
    ("睡前冲突", ("睡觉", "睡前", "熄灯", "熬夜", "不肯睡", "刷牙", "上床")),
    ("手机使用", ("手机", "平板", "iPad", "打游戏", "刷视频", "屏幕", "短视频")),
    ("出门准备", ("出门", "迟到", "书包", "校卡", "早上", "起床")),
    ("考试出分", ("考试", "考砸", "成绩", "分数", "排名", "卷子", "试卷")),
    ("周日返校", ("周日", "返校", "不想上学", "上学", "收心")),
    ("伴侣温差", ("老公", "爸爸", "伴侣", "公婆", "老人", "另一半", "长辈")),
    ("妈妈耗竭", ("累垮", "耗竭", "没电", "撑不住", "透支", "快崩了", "心力交瘁")),
    ("专业求助", ("心理科", "看医生", "医院", "咨询师", "求助", "就医")),
    ("亲子沟通", ("顶嘴", "翻白眼", "不说话", "关门", "沟通", "吵架", "发火", "吼")),
)
PERFECTIONISM_KEYWORD_RULES: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    (
        "diary_pp_high_demand_control",
        "pp_cell_05_rigid_must_list",
        ("必须完美", "必须达标", "不能出错", "一点错都不能", "必须按表", "忍不住改", "替他重做", "忍不住接管", "立满必须", "必须做到"),
    ),
    (
        "diary_pp_catastrophic_error_layers",
        "pp_cell_01_outcome_self_worth",
        ("搞砸了", "不是好妈妈", "不配做妈妈", "又做错了", "前功尽弃", "全划掉", "当妈太失败", "是个失败的家长", "全都白费"),
    ),
    (
        "diary_pp_repair_self_blame",
        "pp_cell_08_suppress_then_explode",
        ("吼完就自责", "吼完又内疚", "痛骂自己", "硬忍", "一直忍到爆发", "憋到爆发", "发火后好内疚", "又没忍住吼", "睡前反复回放"),
    ),
    (
        "diary_scene_fallback_parenting_perfectionism",
        "pp_cell_02_public_crying_shame",
        ("怕别人觉得我没教好", "在外面丢脸", "育儿裁判", "全程高质量", "都要满分", "不敢放手", "标准不同", "不够好", "完美主义"),
    ),
)
GENTLE_FOLLOWUP_BY_SCENE = {
    "作业拖延": "能先写下这几个字已经很不容易了；如果你愿意，可以再多补一句：刚才作业进行到哪一步时，心里那股紧绷最明显？",
    "睡前冲突": "这几句已经能看出你现在挺耗神的；方便的话可以再补一句：刚才睡前是哪句话或哪一幕，让你最难稳住？",
    "手机使用": "先谢谢你把此刻的烦躁记下来；如果还有一点力气，可以再补一句：刚才在手机这件事上，卡住你们俩的具体瞬间是什么？",
    "养育完美主义": "能把此刻的紧绷记下来本身就很有力量；如果你愿意，可以再多补一句：刚才脑海里冒出的那句“我应该/必须……”具体是什么？",
    "妈妈耗竭": "累成这样还能写下这几个字已经很不容易；如果方便，可以再补一句：今天最把你电量抽干的那件事是什么？",
    "亲子沟通": "先抱抱此刻有些无力的自己；如果你愿意，可以再补一句：刚才对话里，是哪一句让你心里一下子堵住了？",
}
DEFAULT_GENTLE_FOLLOWUP = (
    "能把此刻的感受写出来本身就很有价值；如果你愿意，可以再多补一句：刚才具体发生了哪一幕，或者身体哪里先发紧了？"
)
LIBRARY_DEFAULT_BOUNDARY_NOTICE = (
    "以下内容来自心理学文献整理与陪伴者经验，仅用于家庭日常情绪理解与陪伴支持，不构成心理诊断或治疗。"
)
CONTENT_TYPES = ("card", "course", "video", "article", "story", "worksheet")
STEPS = {1: "知道", 2: "理解", 3: "会做", 4: "一起做", 5: "个别辅导"}
SCENES = (
    "作业拖延",
    "睡前冲突",
    "手机使用",
    "出门准备",
    "亲子沟通",
    "妈妈耗竭",
    "考试出分",
    "周日返校",
    "伴侣温差",
    "专业求助",
    "跨诊断情绪",
    "情绪性养育",
    "自评与路径",
    "睡眠与支持",
    "养育完美主义",
    "其他",
)
ECO_LAYERS = ("family", "family_school", "parent_work", "wider_environment")
SOURCE_TYPES = ("real", "literature", "ai")
PUBLISHED_STATUSES = {"published"}


class ContentMapError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def parse_content_id(content_id: str) -> tuple[str, str]:
    """"card:three_second_pause" → ("card", "three_second_pause")；格式不对或类型不在 CONTENT_TYPES 里抛 ValueError。"""
    value = str(content_id or "").strip()
    if ":" not in value:
        raise ValueError("内容编号需要“类型:id”格式")
    content_type, item_id = value.split(":", 1)
    content_type = content_type.strip()
    item_id = item_id.strip()
    if content_type not in CONTENT_TYPES or not item_id:
        raise ValueError("内容类型或编号不正确")
    return content_type, item_id


def load_content_map() -> dict:
    payload = load_content_json(CONTENT_MAP_FILE)
    if not isinstance(payload, dict):
        raise ContentMapError("content_map_invalid", "内容地图格式不正确。")
    items = payload.get("items")
    if not isinstance(items, list):
        raise ContentMapError("content_map_invalid", "内容地图缺少 items。")
    return payload


def _published_items(payload: dict) -> dict[str, dict]:
    return {
        str(item.get("id")): item
        for item in payload.get("items", [])
        if isinstance(item, dict)
        and item.get("id")
        and item.get("status") in PUBLISHED_STATUSES
    }


def _safe_load_content(filename: str) -> dict:
    try:
        payload = load_content_json(filename)
    except (FileNotFoundError, OSError, ValueError):
        return {}
    return payload if isinstance(payload, dict) else {}


def _external_published_targets() -> dict[str, dict]:
    """从 training_cards.json、courses.json、assessment_worksheets.json 加载已发布/启用的外部引用目标。"""
    targets: dict[str, dict] = {}

    for card in _safe_load_content("training_cards.json").get("cards", []):
        if (
            isinstance(card, dict)
            and card.get("id")
            and card.get("enabled") is True
            and card.get("review_status") == "production_approved"
        ):
            content_id = f"card:{card['id']}"
            targets[content_id] = {
                "id": content_id,
                "type": "card",
                "title": card.get("user_facing_title") or card.get("title") or content_id,
            }

    for course in _safe_load_content("courses.json").get("courses", []):
        if isinstance(course, dict) and course.get("id") and course.get("enabled") is True:
            content_id = f"course:{course['id']}"
            targets[content_id] = {
                "id": content_id,
                "type": "course",
                "title": course.get("title") or content_id,
            }

    for worksheet in _safe_load_content("assessment_worksheets.json").get("worksheets", []):
        if (
            isinstance(worksheet, dict)
            and worksheet.get("id")
            and (worksheet.get("enabled_for_user") is True or worksheet.get("enabled") is True)
        ):
            content_id = f"worksheet:{worksheet['id']}"
            targets[content_id] = {
                "id": content_id,
                "type": "worksheet",
                "title": (
                    worksheet.get("display_title")
                    or worksheet.get("title")
                    or worksheet.get("source_title")
                    or content_id
                ),
            }

    return targets


def get_item(content_id: str) -> dict | None:
    parse_content_id(content_id)
    return _published_items(load_content_map()).get(str(content_id))


def load_library(scene: str | None = None) -> dict:
    """读取 content/stories_and_cards.json，只返回已发布知识卡与陪伴故事，支持按 scene 过滤。"""
    payload = _safe_load_content(STORIES_AND_CARDS_FILE)
    if not payload:
        return {
            "boundary_notice": LIBRARY_DEFAULT_BOUNDARY_NOTICE,
            "knowledge_cards": [],
            "stories": [],
        }
    scene_filter = str(scene or "").strip()

    def _filter_items(items) -> list[dict]:
        if not isinstance(items, list):
            return []
        filtered = []
        for item in items:
            if not isinstance(item, dict):
                continue
            if item.get("status") not in PUBLISHED_STATUSES:
                continue
            if scene_filter and str(item.get("scene") or "").strip() != scene_filter:
                continue
            filtered.append(item)
        return filtered

    return {
        "boundary_notice": payload.get("boundary_notice") or LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        "knowledge_cards": _filter_items(payload.get("knowledge_cards")),
        "stories": _filter_items(payload.get("stories")),
    }


def load_phrase_library(scene: str | None = None) -> dict:
    """读取 content/phrase_library.json（10 场景说法、48 组换法、60 条去识别化原声），支持按 scene 过滤。"""
    payload = _safe_load_content(PHRASE_LIBRARY_FILE)
    if not payload:
        return {
            "version": "",
            "boundary_notice": LIBRARY_DEFAULT_BOUNDARY_NOTICE,
            "voice_disclosure": "",
            "scenes": [],
            "phrases": [],
            "swaps": [],
            "parent_voices": [],
            "authority_refs": [],
        }
    scene_filter = str(scene or "").strip()

    def _by_scene(items) -> list[dict]:
        if not isinstance(items, list):
            return []
        if not scene_filter:
            return [it for it in items if isinstance(it, dict)]
        return [
            it
            for it in items
            if isinstance(it, dict) and str(it.get("scene") or "").strip() == scene_filter
        ]

    return {
        "version": payload.get("version") or "",
        "updated_at": payload.get("updated_at") or "",
        "boundary_notice": payload.get("boundary_notice") or LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        "voice_disclosure": payload.get("voice_disclosure") or "",
        "scenes": _by_scene(payload.get("scenes")),
        "phrases": _by_scene(payload.get("phrases")),
        "swaps": _by_scene(payload.get("swaps")),
        "parent_voices": _by_scene(payload.get("parent_voices")),
        "authority_refs": payload.get("authority_refs") or [],
    }


def load_poster_manifest() -> dict:
    """读取 content/knowledge_card_posters_manifest.json（双版本 52 张知识卡海报登记清单）。"""
    payload = _safe_load_content(POSTERS_MANIFEST_FILE)
    if not payload:
        return {
            "version": "",
            "default_edition": "watercolor",
            "editions": [],
            "count": 0,
            "overview": None,
            "posters": [],
        }
    return {
        "version": payload.get("version") or "",
        "updated_at": payload.get("updated_at") or "",
        "design_spec": payload.get("design_spec") or "",
        "default_edition": payload.get("default_edition") or "watercolor",
        "editions": payload.get("editions") or [],
        "count": int(payload.get("count") or len(payload.get("posters") or [])),
        "overview": payload.get("overview"),
        "posters": payload.get("posters") or [],
    }


def _media_root_candidates() -> list[Path]:
    env_root = os.environ.get("SAFEHOME_MEDIA_ROOT", "").strip()
    if env_root:
        return [Path(env_root)]
    return [
        DEFAULT_MEDIA_ROOT,
        DEFAULT_CONTENT_DIR / "media",
        DEFAULT_CONTENT_DIR,
    ]


def _format_explainer_display_title(raw_title: str) -> str:
    text = str(raw_title or "").strip()
    if not text:
        return ""
    stripped = EXPLAINER_TITLE_PREFIX_RE.sub("", text).strip()
    return stripped or text


def _safe_resolve_under_root(root: Path, rel_part: str) -> Path | None:
    part = str(rel_part or "").strip()
    if not part:
        return None
    rel_obj = Path(part)
    if rel_obj.is_absolute() or ".." in rel_obj.parts:
        return None
    try:
        resolved_root = root.resolve()
        if not resolved_root.exists():
            return None
        candidate = (resolved_root / rel_obj).resolve()
        if not candidate.is_relative_to(resolved_root):
            return None
    except (OSError, ValueError):
        return None
    if candidate.is_file() and candidate.suffix.lower() == ".mp4":
        return candidate
    return None


def _resolve_explainer_video_from_item(item: dict, orientation: str = "landscape") -> Path | None:
    ori = str(orientation or "landscape").strip().lower()
    if ori not in EXPLAINER_ORIENTATION_KEYS:
        raise ValueError("不支持的视频方向参数，请使用 landscape 或 portrait。")
    videos = item.get("videos")
    if not isinstance(videos, dict):
        return None
    meta = videos.get(EXPLAINER_ORIENTATION_KEYS[ori])
    if not isinstance(meta, dict):
        return None
    rel_path = str(meta.get("rel_path") or "").strip()
    filename = str(meta.get("filename") or "").strip()
    for root in _media_root_candidates():
        hit = _safe_resolve_under_root(root, rel_path)
        if hit is not None:
            return hit
        if filename and "/" not in filename and "\\" not in filename and ".." not in filename:
            flat_hit = _safe_resolve_under_root(root, filename)
            if flat_hit is not None:
                return flat_hit
    return None


def resolve_scale_explainer_video(explainer_id: str, orientation: str = "landscape") -> Path | None:
    """按 manifest 白名单将 explainer_id (SA-01..SA-09) 与方向映射到磁盘真实 MP4，严格防路径穿越。"""
    ori = str(orientation or "landscape").strip().lower()
    if ori not in EXPLAINER_ORIENTATION_KEYS:
        raise ValueError("不支持的视频方向参数，请使用 landscape 或 portrait。")
    raw_id = str(explainer_id or "").strip()
    if "/" in raw_id or "\\" in raw_id or ".." in raw_id:
        return None
    eid = raw_id.upper()
    if not EXPLAINER_ID_RE.match(eid):
        return None
    payload = _safe_load_content(SCALE_EXPLAINERS_MANIFEST_FILE)
    for item in payload.get("explainers") or []:
        if not isinstance(item, dict):
            continue
        if item.get("status") not in PUBLISHED_STATUSES:
            continue
        if str(item.get("id") or "").strip().upper() == eid:
            return _resolve_explainer_video_from_item(item, ori)
    return None


def load_scale_explainers(worksheet_id: str | None = None) -> dict:
    """读取 content/scale_explainers_manifest.json（9 支核心量表科普动画与测评前导览清单），支持按 worksheet_id 过滤。"""
    payload = _safe_load_content(SCALE_EXPLAINERS_MANIFEST_FILE)
    if not payload:
        return {
            "version": "",
            "boundary_notice": LIBRARY_DEFAULT_BOUNDARY_NOTICE,
            "clinical_review_notice": "",
            "count": 0,
            "explainers": [],
        }
    wid = str(worksheet_id or "").strip()
    raw_items = [it for it in (payload.get("explainers") or []) if isinstance(it, dict)]
    if wid:
        raw_items = [it for it in raw_items if wid in (it.get("worksheet_ids") or [])]

    enriched_items: list[dict] = []
    for it in raw_items:
        eid = str(it.get("id") or "").strip().upper()
        enriched = dict(it)
        enriched["display_title"] = _format_explainer_display_title(
            str(it.get("title") or it.get("scale_name") or eid)
        )
        enriched["video_urls"] = {
            "landscape": f"/api/content-map/scale-explainers/{eid}/video?orientation=landscape",
            "portrait": f"/api/content-map/scale-explainers/{eid}/video?orientation=portrait",
        }
        has_landscape = _resolve_explainer_video_from_item(it, "landscape") is not None
        has_portrait = _resolve_explainer_video_from_item(it, "portrait") is not None
        enriched["has_playable_video"] = bool(has_landscape or has_portrait)
        enriched_items.append(enriched)

    return {
        "version": payload.get("version") or "",
        "updated_at": payload.get("updated_at") or "",
        "visual_style": payload.get("visual_style") or "",
        "boundary_notice": payload.get("boundary_notice") or LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        "clinical_review_notice": payload.get("clinical_review_notice") or "",
        "count": len(enriched_items),
        "explainers": enriched_items,
    }


def _strip_punctuation_and_space(text: str) -> str:
    return re.sub(r"[\s，。！？、；：“”\"'‘’（）()【】\[\]《》…—\-~!?.,;:/\\|]+", "", str(text or ""))


def _extract_writing_excerpt(text: str, max_len: int = 24) -> str:
    compact = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(compact) <= max_len:
        return compact
    clipped = compact[:max_len]
    for sep in ("，", "。", "！", "？", "；", ",", " "):
        idx = clipped.rfind(sep)
        if idx >= 10:
            clipped = clipped[:idx]
            break
    return clipped.rstrip("，。！？；, ") + "…"


def _parse_mood_score(value) -> int | None:
    if value is None or value == "":
        return None
    try:
        score = int(round(float(value)))
    except (TypeError, ValueError):
        return None
    return max(0, min(10, score))


def _detect_extra_crisis_harm(text: str) -> list[str]:
    hits: list[str] = []
    for kw in EXTRA_CRISIS_HARM_KEYWORDS:
        for match in re.finditer(re.escape(kw), text):
            before = text[max(0, match.start() - 10) : match.start()]
            if any(marker in before for marker in NEGATION_MARKERS):
                continue
            hits.append(kw)
            break
    return hits


def _infer_writing_scene(raw_scene: str, text: str) -> str:
    scene = str(raw_scene or "").strip()
    if scene and scene != "其他":
        return scene
    for candidate_scene, keywords in SCENE_INFERENCE_KEYWORDS:
        if any(kw in text for kw in keywords):
            return candidate_scene
    return scene or "其他"


def _evaluate_writing_quality(text: str, scene: str) -> dict:
    cleaned = _strip_punctuation_and_space(text)
    char_count = len(cleaned)
    is_too_short = char_count < 12

    residual = cleaned
    for token in sorted(VAGUE_EMOTION_TOKENS + VAGUE_FILLER_TOKENS, key=len, reverse=True):
        residual = residual.replace(token, "")
    is_vague_only = len(residual) < 4

    if is_too_short or is_vague_only:
        if is_too_short and is_vague_only:
            reason = "short_and_vague"
        elif is_too_short:
            reason = "too_short"
        else:
            reason = "vague_emotion_only"
        followup = GENTLE_FOLLOWUP_BY_SCENE.get(scene, DEFAULT_GENTLE_FOLLOWUP)
        return {
            "needs_gentle_followup": True,
            "status": "gentle_followup",
            "reason": reason,
            "effective_char_count": char_count,
            "gentle_followup": followup,
        }

    return {
        "needs_gentle_followup": False,
        "status": "specific_enough",
        "reason": "concrete_record",
        "effective_char_count": char_count,
        "gentle_followup": "",
    }


def _match_assessment_rule(context: dict) -> dict | None:
    worksheet_id = str(context.get("worksheet_id") or "").strip()
    if not worksheet_id:
        return None
    dimension = str(context.get("dimension") or "").strip()
    level = str(context.get("level") or "").strip()
    profile_code = str(context.get("profile_code") or "").strip()

    rules = _safe_load_content(ASSESSMENT_TRAINING_MAP_FILE).get("rules") or []
    exact_dim: dict | None = None
    exact_profile: dict | None = None
    default_ws: dict | None = None

    for rule in rules:
        if not isinstance(rule, dict):
            continue
        cond = rule.get("trigger_condition") or {}
        if str(cond.get("worksheet_id") or "").strip() != worksheet_id:
            continue
        if dimension and str(cond.get("dimension") or "").strip() == dimension:
            if not level or str(cond.get("level") or "").strip() == level:
                exact_dim = rule
                break
        if profile_code and str(cond.get("profile_code") or "").strip() == profile_code:
            exact_profile = rule
        if not cond.get("dimension") and not cond.get("profile_code") and default_ws is None:
            default_ws = rule

    return exact_dim or exact_profile or default_ws


def _match_phrase_support(scene: str) -> dict | None:
    payload = _safe_load_content(PHRASE_LIBRARY_FILE)
    if not payload:
        return None
    action_tip = ""
    for item in payload.get("scenes") or []:
        if isinstance(item, dict) and str(item.get("scene") or "").strip() == scene:
            action_tip = str(item.get("action_tip") or "").strip()
            break
    phrase_item = next(
        (
            it
            for it in (payload.get("phrases") or [])
            if isinstance(it, dict) and str(it.get("scene") or "").strip() == scene and it.get("text")
        ),
        None,
    )
    if not action_tip and not phrase_item:
        return None
    return {
        "scene": scene,
        "phrase_id": str((phrase_item or {}).get("id") or "") or None,
        "text": str((phrase_item or {}).get("text") or "").strip(),
        "action_tip": action_tip,
    }


def evaluate_writing_feedback(payload: dict) -> dict:
    """基于现有可审计 JSON 规则生成轻量写后温柔自检与三段式即时回应。

    规则来源：risk_keywords.json、feedback_rules.json、diary_training_map.json、
    assessment_training_map.json、phrase_library.json、parenting_perfectionism_grid.json。
    """
    if not isinstance(payload, dict):
        raise ValueError("请求体格式不正确。")

    text = str(payload.get("text") or "").strip()
    if not text:
        raise ValueError("请先写下一点此刻的片段或感受。")

    mood_score = _parse_mood_score(payload.get("mood_score"))
    raw_context = payload.get("context")
    context_dict = raw_context if isinstance(raw_context, dict) else {}
    context_text = raw_context.strip() if isinstance(raw_context, str) else str(context_dict.get("note") or "").strip()

    scene = _infer_writing_scene(str(payload.get("scene") or "").strip(), text)
    combined_for_risk = f"{text}\n{context_text}".strip()

    # 1. 危机硬拦截（自伤/他伤/失控伤害关键词优先切安全指引）
    risk_result = check_text_risk(combined_for_risk, source="writing_feedback")
    extra_harm_hits = _detect_extra_crisis_harm(combined_for_risk)
    is_crisis = (
        risk_result.get("risk_level") == "high"
        or risk_result.get("allow_auto_feedback") is False
        or risk_result.get("safety_route") == "urgent_human_review"
        or bool(extra_harm_hits)
    )

    if is_crisis:
        matched_cats = risk_result.get("matched_categories") or []
        if matched_cats:
            category_id = str(matched_cats[0].get("id") or "high_risk_signal")
            rule_source = "risk_keywords.json"
            safe_msg = str(risk_result.get("safe_response") or "").strip()
        else:
            category_id = "out_of_control_harm"
            rule_source = "writing_safety_guard"
            safe_msg = (
                "感受到此刻情绪已经紧绷到快要失控。请立刻离开当前冲突房间、先确保你和孩子都在安全空间，"
                "并第一时间联系身边可信任的家人或专业支持，不要独自硬扛。"
            )
        if not safe_msg:
            safe_msg = (
                "如果你或身边的人此刻面临伤害自己或他人的危险，请立刻停止独自承受，优先保障人身安全并联系紧急支持。"
            )

        safety_guidance = {
            "title": "此刻先暂停记录，安全放在第一位",
            "message": safe_msg,
            "hotlines": [
                {"name": "全国统一心理援助热线", "number": "12356"},
                {"name": "医疗急救", "number": "120"},
                {"name": "紧急报警", "number": "110"},
            ],
            "immediate_steps": [
                "先把手机放稳、暂时离开当前冲突房间或远离可能造成伤害的物品，确保你和孩子都在安全位置。",
                "立刻给身边一位可信任的家人/朋友打电话搭把手，或拨打全国心理援助热线 12356 / 120 / 110。",
            ],
            "emergency_routes": [
                "/pages/emergency-guide/index",
                "/pages/emergency-resources/index",
            ],
        }
        mirror = "看到你写下的这些话，能感受到此刻的压力已经非常沉重，甚至让人快要扛不住。"
        pattern = "当出现可能伤害自己、孩子或他人的紧绷信号时，此刻最重要的不是分析原因或做普通练习，而是立刻护住安全。"
        micro_step = "现在先暂停写作业或复盘：立刻退开一步到安全空间，联系可信任的家人搭把手，或直接拨打全国心理援助热线 12356（紧急情况拨打 120 / 110）。"
        matched_rule_id = f"crisis_intercept:{category_id}"
        cleaned_len = len(_strip_punctuation_and_space(text))
        return {
            "scene": scene,
            "mood_score": mood_score,
            "crisis_intercept": True,
            "safety_guidance": safety_guidance,
            "quality_check": {
                "needs_gentle_followup": False,
                "status": "crisis_intercept",
                "reason": "crisis_intercept",
                "effective_char_count": cleaned_len,
                "gentle_followup": "",
            },
            "response": {
                "mirror": mirror,
                "pattern": pattern,
                "micro_step": micro_step,
            },
            "mirror": mirror,
            "pattern": pattern,
            "micro_step": micro_step,
            "matched_rule_id": matched_rule_id,
            "matched_rule_source": rule_source,
            "recommended_card_ids": [],
            "suggested_phrase": None,
            "audit": {
                "matched_rule_id": matched_rule_id,
                "matched_rule_source": rule_source,
                "feedback_rule_ids": [],
                "assessment_rule_id": None,
                "perfectionism_cell_id": None,
                "phrase_scene": None,
                "phrase_id": None,
                "risk_level": "high",
                "safety_route": risk_result.get("safety_route") or "urgent_human_review",
                "extra_harm_keywords": extra_harm_hits,
            },
            "boundary_notice": WRITING_CRISIS_BOUNDARY_NOTICE,
        }

    # 2. 轻量作业质量温柔自检（绝不打低分）
    quality_check = _evaluate_writing_quality(text, scene)

    # 3. 依据现有可审计 JSON 规则匹配三段式即时回应
    feedback_rules_payload = _safe_load_content(FEEDBACK_RULES_FILE)
    matched_fb_rules = [
        rule
        for rule in (feedback_rules_payload.get("rules") or [])
        if isinstance(rule, dict)
        and any(kw and kw in text for kw in (rule.get("match_keywords") or []))
    ]
    matched_fb_ids = [str(r.get("id") or "") for r in matched_fb_rules if r.get("id")]

    diary_rules = [
        rule
        for rule in (_safe_load_content(DIARY_TRAINING_MAP_FILE).get("rules") or [])
        if isinstance(rule, dict)
    ]
    diary_by_id = {str(r.get("rule_id") or ""): r for r in diary_rules if r.get("rule_id")}

    # 安全养育完美主义关键词规则与九宫格映射
    pp_rule_id: str | None = None
    pp_cell_id: str | None = None
    for target_rule_id, cell_id, keywords in PERFECTIONISM_KEYWORD_RULES:
        if any(kw in text for kw in keywords):
            pp_rule_id = target_rule_id
            pp_cell_id = cell_id
            if scene == "其他":
                scene = "养育完美主义"
            break

    pp_cell_note = ""
    if pp_cell_id:
        grid_payload = _safe_load_content(PERFECTIONISM_GRID_FILE)
        for cell in grid_payload.get("cells") or []:
            if isinstance(cell, dict) and cell.get("id") == pp_cell_id:
                pp_cell_note = str(cell.get("normalized_note") or "").strip()
                break

    # 在 diary_training_map.json 中择优匹配
    matched_diary_rule: dict | None = None
    is_specific_diary_match = False

    if pp_rule_id and pp_rule_id in diary_by_id:
        matched_diary_rule = diary_by_id[pp_rule_id]
        is_specific_diary_match = True
    elif matched_fb_ids:
        # 优先匹配 scene + feedback_rule_id（如养育完美主义专属规则）
        for rule in diary_rules:
            cond = rule.get("trigger_condition") or {}
            if cond.get("feedback_rule_id") in matched_fb_ids and str(cond.get("scene") or "").strip() == scene:
                matched_diary_rule = rule
                is_specific_diary_match = True
                break
        if matched_diary_rule is None:
            for rule in diary_rules:
                cond = rule.get("trigger_condition") or {}
                if cond.get("feedback_rule_id") in matched_fb_ids and not cond.get("scene"):
                    matched_diary_rule = rule
                    is_specific_diary_match = True
                    break

    if matched_diary_rule is None:
        for rule in diary_rules:
            cond = rule.get("trigger_condition") or {}
            if str(cond.get("scene") or "").strip() == scene and not cond.get("feedback_rule_id"):
                matched_diary_rule = rule
                break

    if matched_diary_rule is None:
        matched_diary_rule = diary_by_id.get("diary_scene_fallback_other")

    # 若 context 携带测评量表信息，联动 assessment_training_map.json
    matched_assessment_rule = _match_assessment_rule(context_dict)

    # 决定主溯源规则（具体行为/完美主义关键词 > 测评量表规则 > 场景兜底规则）
    if is_specific_diary_match and matched_diary_rule is not None:
        primary_rule = matched_diary_rule
        matched_rule_id = str(primary_rule.get("rule_id") or "")
        matched_rule_source = (
            PERFECTIONISM_GRID_FILE if pp_rule_id else DIARY_TRAINING_MAP_FILE
        )
    elif matched_assessment_rule is not None:
        primary_rule = matched_assessment_rule
        matched_rule_id = str(primary_rule.get("rule_id") or "")
        matched_rule_source = ASSESSMENT_TRAINING_MAP_FILE
    elif matched_diary_rule is not None:
        primary_rule = matched_diary_rule
        matched_rule_id = str(primary_rule.get("rule_id") or "")
        matched_rule_source = DIARY_TRAINING_MAP_FILE
    else:
        primary_rule = {}
        matched_rule_id = "writing_general_support"
        matched_rule_source = FEEDBACK_RULES_FILE

    phrase_support = _match_phrase_support(scene)
    excerpt = _extract_writing_excerpt(text)

    # 段 1：mirror（看见原话）
    mood_note = ""
    if mood_score is not None and mood_score >= 8:
        mood_note = "此刻情绪温度已经拉得很满，先不用急着讲道理或立刻改完所有事。"
    elif mood_score is not None and mood_score >= 6:
        mood_note = "看得出来这一下让你心里绷得挺紧。"
    if quality_check["needs_gentle_followup"]:
        mirror = (
            f"你写下了“{excerpt}”，哪怕此刻只有短短几个字，能停下来把感受落成文字就已经很不容易。{mood_note}"
        ).strip()
    else:
        mirror = (
            f"看到你写到“{excerpt}”，在「{scene}」这一幕里承受着不小的拉扯，还愿意停下来记下来，这份觉察本身就很难得。{mood_note}"
        ).strip()

    # 段 2：pattern（悄悄发力的地方）
    primary_reason = str(primary_rule.get("reason") or "").strip()
    fb_explanation = str(matched_fb_rules[0].get("explanation") or "").strip() if matched_fb_rules else ""
    if pp_cell_note:
        pattern = f"这里悄悄在发力的，常常是一份想把孩子照顾好的用心被拉得太紧：{pp_cell_note}"
    elif primary_reason:
        pattern = f"这里悄悄在发力的地方是：{primary_reason}"
    elif fb_explanation:
        pattern = f"这里悄悄在发力的线索是：{fb_explanation}"
    else:
        pattern = "这里悄悄在发力的，往往是疲惫和担心叠在一起，让大脑自动切进了“赶紧解决、不能出错”的紧绷模式。"

    # 段 3：micro_step（今晚可试的一小步）
    suggestion = str(primary_rule.get("today_suggestion") or "").strip()
    alt_resp = str(matched_fb_rules[0].get("alternative_response") or "").strip() if matched_fb_rules else ""
    step_parts: list[str] = []
    if suggestion:
        step_parts.append(suggestion)
    elif alt_resp:
        step_parts.append(alt_resp)
    else:
        step_parts.append("今晚先不做大改动，挑一个 3 分钟内能完成的小停顿，先照顾好自己的呼吸。")

    if phrase_support:
        if phrase_support.get("action_tip"):
            step_parts.append(f"落地动作提示：{phrase_support['action_tip']}")
        elif phrase_support.get("text"):
            step_parts.append(f"手边可直接借用的一句话：{phrase_support['text']}")
    micro_step = " ".join(step_parts)

    recommended_card_ids = [
        str(cid) for cid in (primary_rule.get("recommended_card_ids") or []) if cid
    ][:3]

    return {
        "scene": scene,
        "mood_score": mood_score,
        "crisis_intercept": False,
        "safety_guidance": None,
        "quality_check": quality_check,
        "response": {
            "mirror": mirror,
            "pattern": pattern,
            "micro_step": micro_step,
        },
        "mirror": mirror,
        "pattern": pattern,
        "micro_step": micro_step,
        "matched_rule_id": matched_rule_id,
        "matched_rule_source": matched_rule_source,
        "recommended_card_ids": recommended_card_ids,
        "suggested_phrase": (
            {
                "text": phrase_support["text"],
                "action_tip": phrase_support["action_tip"],
            }
            if phrase_support
            else None
        ),
        "audit": {
            "matched_rule_id": matched_rule_id,
            "matched_rule_source": matched_rule_source,
            "feedback_rule_ids": matched_fb_ids,
            "assessment_rule_id": str((matched_assessment_rule or {}).get("rule_id") or "") or None,
            "perfectionism_cell_id": pp_cell_id,
            "phrase_scene": (phrase_support or {}).get("scene"),
            "phrase_id": (phrase_support or {}).get("phrase_id"),
            "risk_level": risk_result.get("risk_level") or "low",
            "safety_route": risk_result.get("safety_route") or "standard",
        },
        "boundary_notice": WRITING_FEEDBACK_BOUNDARY_NOTICE,
    }


def get_next_steps(content_id: str, risk_level: str | None = None) -> list[dict]:
    """只返回已发布的条目；risk_level 为 high 时返回空列表，由页面显示求助入口。"""
    if str(risk_level or "").strip().lower() == "high":
        return []
    parse_content_id(content_id)
    published = _published_items(load_content_map())
    item = published.get(str(content_id))
    if item is None:
        return []
    next_ids = item.get("next") or []
    if not isinstance(next_ids, list):
        return []
    external = _external_published_targets()
    result = []
    for next_id in next_ids:
        key = str(next_id)
        target = published.get(key) or external.get(key)
        if target is None:
            continue
        try:
            target_type, _ = parse_content_id(key)
        except ValueError:
            continue
        result.append(
            {
                "id": key,
                "type": target_type,
                "title": target.get("title") or key,
            }
        )
    return result


def validate_references(payload: dict | None = None) -> list[str]:
    """返回问题列表：编号不存在、缺少下一步、出现绕圈。空列表表示通过。"""
    payload = payload if payload is not None else load_content_map()
    items = [item for item in payload.get("items", []) if isinstance(item, dict)]
    problems: list[str] = []
    ids: set[str] = set()
    for item in items:
        content_id = str(item.get("id") or "").strip()
        try:
            content_type, _ = parse_content_id(content_id)
        except ValueError as exc:
            problems.append(f"编号格式不正确：{content_id or '<空>'}（{exc}）")
            continue
        if item.get("type") != content_type:
            problems.append(f"类型与编号不一致：{content_id}")
        if content_id in ids:
            problems.append(f"编号重复：{content_id}")
        ids.add(content_id)

    external = _external_published_targets()
    graph: dict[str, list[str]] = {}
    for item in items:
        content_id = str(item.get("id") or "").strip()
        if content_id not in ids:
            continue
        next_ids = item.get("next")
        if not isinstance(next_ids, list) or not next_ids:
            problems.append(f"缺少下一步：{content_id}")
            continue
        graph[content_id] = []
        for next_id in next_ids:
            next_id = str(next_id)
            try:
                parse_content_id(next_id)
            except ValueError:
                problems.append(f"下一步编号格式不正确：{content_id} → {next_id}")
                continue
            if next_id in ids:
                graph[content_id].append(next_id)
            elif next_id in external:
                continue
            else:
                problems.append(f"下一步不存在：{content_id} → {next_id}")
                continue

    visiting: set[str] = set()
    visited: set[str] = set()

    def walk(node: str) -> None:
        if node in visiting:
            problems.append(f"出现绕圈：{node}")
            return
        if node in visited:
            return
        visiting.add(node)
        for target in graph.get(node, []):
            walk(target)
        visiting.discard(node)
        visited.add(node)

    for node in graph:
        walk(node)
    return sorted(set(problems))
