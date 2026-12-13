"""Shared validation for the project-owned 240-case engineering fixture.

A matching file digest proves only which bytes were read. It cannot replace
checking the fixture declaration, structure or the digest of the actual cases.
"""

import hashlib
import json


FIXTURE_ID = "safehome_synthetic_affect_240_v1"
FIXTURE_NAME = "synthetic_affect_benchmark_240.json"
FIXTURE_VERSION = "2026-07-20-t29-synthetic-affect-v1"
CASE_COUNT = 240
CASE_IDS = frozenset(f"syn-affect-{number:03d}" for number in range(1, CASE_COUNT + 1))
EMOTION_LABELS = frozenset({
    "anxiety", "fear", "anger", "irritation", "sadness", "helplessness",
    "guilt", "shame", "calm", "positive", "unknown", "unmapped",
})


class SyntheticFixtureError(ValueError):
    def __init__(self, message: str, code: str = "synthetic_fixture_invalid", status: int = 503):
        super().__init__(message)
        self.code = code
        self.status = status


def parse_fixture(raw: bytes) -> dict:
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (ValueError, RecursionError) as exc:
        raise SyntheticFixtureError("合成分析基准格式无效。") from exc
    if not isinstance(payload, dict):
        raise SyntheticFixtureError("合成分析基准须为对象。")
    if payload.get("version") != FIXTURE_VERSION:
        raise SyntheticFixtureError("合成分析基准版本与目录不一致。")
    if payload.get("contains_real_data") is not False:
        raise SyntheticFixtureError(
            "只允许明确标记为不含真实数据的项目自有合成基准。",
            "synthetic_fixture_rights_gate_failed",
            409,
        )
    cases = payload.get("cases")
    if (
        payload.get("generator_label_is_human_gold") is not False
        or payload.get("case_count") != CASE_COUNT
        or not isinstance(cases, list)
        or len(cases) != CASE_COUNT
    ):
        raise SyntheticFixtureError("合成基准必须明确非人工金标且包含240例。")
    seen = set()
    for case in cases:
        if (
            not isinstance(case, dict)
            or case.get("synthetic") is not True
            or not all(
                isinstance(case.get(key), str) and case[key].strip()
                for key in ("id", "text", "generator_label", "subgroup")
            )
            or case["id"] not in CASE_IDS
            or case["id"] in seen
            or case["generator_label"] not in EMOTION_LABELS
        ):
            raise SyntheticFixtureError("合成案例字段无效或编号重复。")
        seen.add(case["id"])
    try:
        rendered = json.dumps(
            cases, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False,
        ).encode("utf-8")
    except (ValueError, RecursionError) as exc:
        raise SyntheticFixtureError("合成案例格式无效。") from exc
    if hashlib.sha256(rendered).hexdigest() != payload.get("case_hash"):
        raise SyntheticFixtureError("合成基准哈希不一致。", "synthetic_fixture_hash_mismatch")
    return payload
