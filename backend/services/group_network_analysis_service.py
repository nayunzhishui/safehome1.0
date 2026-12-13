"""Privacy-preserving, group-only social network description."""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter, deque
from datetime import date
from math import fsum
from statistics import median


class NetworkAnalysisError(ValueError):
    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code = code
        self.status = status
        self.details: dict = {}


SENSITIVE_FIELDS = {
    "raw_text",
    "message",
    "content",
    "nickname",
    "name",
    "phone",
    "email",
    "openid",
    "unionid",
    "user_id",
    "participant_id",
    "relationship_label",
}


def public_policy(policy: dict) -> dict:
    return {
        "version": policy["version"],
        "status": policy["status"],
        "research_questions": policy["research_questions"],
        "node_definition": policy["node_definition"],
        "edge_definition": policy["edge_definition"],
        "window_definition": policy["window_definition"],
        "missingness_definition": policy["missingness_definition"],
        "boundary_variants": policy["boundary_variants"],
        "minimum_privacy_thresholds": policy["minimum_privacy_thresholds"],
        "participant_visible": policy["participant_visible"],
        "individual_metrics_allowed": policy["individual_metrics_allowed"],
        "training_model": policy["training_model"],
        "causal_inference_allowed": policy["causal_inference_allowed"],
        "family_quality_inference_allowed": policy[
            "family_quality_inference_allowed"
        ],
        "production_group_data_allowed": policy["production_group_data_allowed"],
        "real_data_gate": policy["real_data_gate"],
        "boundary_notice": policy["boundary_notice"],
    }


def _find_sensitive_field(value) -> str | None:
    if isinstance(value, dict):
        for key, nested in value.items():
            if str(key).lower() in SENSITIVE_FIELDS:
                return str(key)
            found = _find_sensitive_field(nested)
            if found:
                return found
    elif isinstance(value, list):
        for nested in value:
            found = _find_sensitive_field(nested)
            if found:
                return found
    return None


def validate_group_network(payload: dict, policy: dict) -> dict:
    if not isinstance(payload, dict):
        raise NetworkAnalysisError("network_payload_invalid", "网络分析输入必须为对象")
    sensitive = _find_sensitive_field(payload)
    if sensitive:
        raise NetworkAnalysisError(
            "network_sensitive_field_forbidden",
            f"群体网络分析不得接收身份或正文内容字段：{sensitive}",
        )
    allowed = {
        "schema", "version", "contains_real_data", "data_class", "output_mode",
        "research_question_id", "expected_missing_edge_rate", "nodes", "windows",
        "fixture_hash", "boundary_notice",
    }
    if set(payload) - allowed:
        raise NetworkAnalysisError("network_shape_invalid", "仅允许登记的群体分析字段")
    if payload.get("output_mode") != "group_aggregate":
        raise NetworkAnalysisError(
            "network_individual_output_forbidden",
            "网络分析只允许群体聚合输出",
        )
    if payload.get("data_class") != "synthetic" or payload.get(
        "contains_real_data"
    ) is not False:
        raise NetworkAnalysisError(
            "network_real_data_gate_closed",
            "真实群体网络数据门禁尚未批准，当前只允许合成数据",
            409,
        )
    question_ids = {
        item["id"] for item in policy.get("research_questions", [])
    }
    question = payload.get("research_question_id")
    if not isinstance(question, str) or question not in question_ids:
        raise NetworkAnalysisError(
            "network_research_question_invalid", "研究问题未在政策中登记"
        )
    nodes = payload.get("nodes")
    windows = payload.get("windows")
    if not isinstance(nodes, list) or not isinstance(windows, list):
        raise NetworkAnalysisError(
            "network_shape_invalid", "网络分析需要节点数组和窗口数组"
        )
    limits = policy["input_limits"]
    if not nodes or len(nodes) > int(limits["maximum_nodes"]):
        raise NetworkAnalysisError(
            "network_node_count_invalid", "节点数为空或超过工程上限"
        )
    pattern = re.compile(limits["node_id_pattern"])
    node_ids: set[str] = set()
    for node in nodes:
        if not isinstance(node, dict) or set(node) != {
            "id",
            "approved_cohort",
            "observed",
            "active",
        }:
            raise NetworkAnalysisError(
                "network_node_shape_invalid", "节点只允许去标识ID和三类边界状态"
            )
        if any(
            not isinstance(node[field], bool)
            for field in ("approved_cohort", "observed", "active")
        ):
            raise NetworkAnalysisError(
                "network_node_boundary_invalid", "节点边界状态必须为布尔值"
            )
        node_id = str(node.get("id") or "")
        if not pattern.fullmatch(node_id) or node_id in node_ids:
            raise NetworkAnalysisError(
                "network_node_id_invalid", "节点ID必须是唯一的分析专用代号"
            )
        node_ids.add(node_id)
    maximum_windows = int(policy["window_definition"]["maximum_windows_per_run"])
    if not 1 <= len(windows) <= maximum_windows:
        raise NetworkAnalysisError(
            "network_window_count_invalid", "观察窗口数量无效"
        )
    window_ids: set[str] = set()
    dated_windows: list[tuple[date, date, dict]] = []
    for window in windows:
        if not isinstance(window, dict) or set(window) != {
            "id",
            "start_date",
            "end_date",
            "edges",
        }:
            raise NetworkAnalysisError(
                "network_window_shape_invalid", "观察窗口字段不符合契约"
            )
        window_id = window["id"]
        if (
            not isinstance(window_id, str)
            or not window_id.strip()
            or window_id in window_ids
        ):
            raise NetworkAnalysisError(
                "network_window_id_invalid", "观察窗口ID必须是非空唯一字符串"
            )
        window_ids.add(window_id)
        try:
            start = date.fromisoformat(str(window["start_date"]))
            end = date.fromisoformat(str(window["end_date"]))
        except (TypeError, ValueError) as exc:
            raise NetworkAnalysisError(
                "network_window_date_invalid", "观察窗口日期无效"
            ) from exc
        days = (end - start).days + 1
        if not (
            int(policy["window_definition"]["minimum_days"])
            <= days
            <= int(policy["window_definition"]["maximum_days"])
        ):
            raise NetworkAnalysisError(
                "network_window_duration_invalid", "观察窗口长度超出政策范围"
            )
        edges = window["edges"]
        if not isinstance(edges, list) or len(edges) > int(
            limits["maximum_edges_per_window"]
        ):
            raise NetworkAnalysisError(
                "network_edge_count_invalid", "边数量格式无效或超过工程上限"
            )
        seen_edges: set[tuple[str, str]] = set()
        for edge in edges:
            if not isinstance(edge, dict) or set(edge) != {
                "source",
                "target",
                "weight",
            }:
                raise NetworkAnalysisError(
                    "network_edge_shape_invalid", "边只允许来源、目标和权重"
                )
            source, target = str(edge["source"]), str(edge["target"])
            pair = tuple(sorted((source, target)))
            if (
                source not in node_ids
                or target not in node_ids
                or source == target
                or pair in seen_edges
            ):
                raise NetworkAnalysisError(
                    "network_edge_invalid", "边端点不存在、重复或形成自环"
                )
            seen_edges.add(pair)
            weight = edge["weight"]
            if type(weight) not in (int, float) or not 0 < weight <= 1000:
                raise NetworkAnalysisError(
                    "network_edge_weight_invalid", "边权重必须为正数"
                )
        dated_windows.append((start, end, window))
    dated_windows.sort(key=lambda item: (item[0], item[1], item[2]["id"]))
    for previous, current in zip(dated_windows, dated_windows[1:]):
        if current[0] <= previous[1]:
            raise NetworkAnalysisError(
                "network_window_overlap", "观察窗口日期不得重叠"
            )
    missing_rate = payload.get("expected_missing_edge_rate", 0)
    if type(missing_rate) not in (int, float) or not 0 <= missing_rate <= 1:
        raise NetworkAnalysisError(
            "network_missingness_invalid", "预期缺失率必须为0至1数值"
        )
    return {**payload, "windows": [item[2] for item in dated_windows]}


def _distribution(values: list[float]) -> dict:
    ordered = sorted(values)
    return {
        "count": len(ordered),
        "minimum": round(ordered[0], 4) if ordered else None,
        "median": round(float(median(ordered)), 4) if ordered else None,
        "mean": round(sum(ordered) / len(ordered), 4) if ordered else None,
        "maximum": round(ordered[-1], 4) if ordered else None,
    }


def _component_sizes(
    node_ids: set[str], edges: list[dict], threshold: float
) -> list[int]:
    graph = {node_id: set() for node_id in node_ids}
    for edge in edges:
        if float(edge["weight"]) >= threshold:
            graph[edge["source"]].add(edge["target"])
            graph[edge["target"]].add(edge["source"])
    seen: set[str] = set()
    sizes: list[int] = []
    for start in sorted(node_ids):
        if start in seen:
            continue
        queue = deque([start])
        seen.add(start)
        size = 0
        while queue:
            current = queue.popleft()
            size += 1
            for neighbor in graph[current] - seen:
                seen.add(neighbor)
                queue.append(neighbor)
        sizes.append(size)
    return sorted(sizes)


def _edges_within(node_ids: set[str], edges: list[dict]) -> list[dict]:
    return [
        edge
        for edge in edges
        if edge["source"] in node_ids and edge["target"] in node_ids
    ]


def _adjacency(node_ids: set[str], edges: list[dict]) -> dict[str, set[str]]:
    graph = {node_id: set() for node_id in node_ids}
    for edge in edges:
        graph[edge["source"]].add(edge["target"])
        graph[edge["target"]].add(edge["source"])
    return graph


def _average_clustering(graph: dict[str, set[str]]) -> float:
    """Mean local clustering (unweighted) over nodes with at least two neighbours."""

    values = []
    for neighbours in graph.values():
        degree = len(neighbours)
        if degree < 2:
            continue
        ordered = sorted(neighbours)
        links = sum(
            1
            for index, first in enumerate(ordered)
            for second in ordered[index + 1:]
            if second in graph[first]
        )
        values.append(2 * links / (degree * (degree - 1)))
    return round(fsum(values) / len(values), 4) if values else 0.0


def _degree_centralization(graph: dict[str, set[str]]) -> float:
    """Freeman degree centralization: 0 when degrees are equal, 1 for a star.

    Only the group-level value is reported; no node is identified.
    """

    node_count = len(graph)
    if node_count < 3:
        return 0.0
    degrees = [len(neighbours) for neighbours in graph.values()]
    peak = max(degrees)
    return round(
        sum(peak - degree for degree in degrees) / ((node_count - 1) * (node_count - 2)),
        4,
    )


def _edge_keys(node_ids: set[str], edges: list[dict]) -> set[tuple[str, str]]:
    return {
        tuple(sorted((edge["source"], edge["target"])))
        for edge in _edges_within(node_ids, edges)
    }


def _aggregate(
    node_ids: set[str], edges: list[dict], policy: dict
) -> dict:
    filtered = sorted(
        _edges_within(node_ids, edges),
        key=lambda edge: tuple(sorted((edge["source"], edge["target"]))),
    )
    node_count = len(node_ids)
    edge_count = len(filtered)
    possible_edges = node_count * (node_count - 1) / 2
    strength = Counter({node_id: 0.0 for node_id in node_ids})
    for edge in filtered:
        weight = float(edge["weight"])
        strength[edge["source"]] += weight
        strength[edge["target"]] += weight
    graph = _adjacency(node_ids, filtered)
    sizes = _component_sizes(
        node_ids,
        filtered,
        float(policy["community_edge_weight_threshold"]),
    )
    minimum_community = int(
        policy["minimum_privacy_thresholds"]["community_size"]
    )
    visible_sizes = [size for size in sizes if size >= minimum_community]
    return {
        "node_count": node_count,
        "edge_count": edge_count,
        "density": round(edge_count / possible_edges, 4)
        if possible_edges
        else 0.0,
        "weighted_strength_distribution": _distribution(list(strength.values())),
        "average_clustering": _average_clustering(graph),
        "degree_centralization": _degree_centralization(graph),
        "component_count": len(sizes),
        "community_size_distribution": _distribution(
            [float(size) for size in visible_sizes]
        ),
        "suppressed_small_community_count": len(sizes) - len(visible_sizes),
    }


def _boundary_nodes(nodes: list[dict], variant: str) -> set[str]:
    field = {
        "approved_cohort": "approved_cohort",
        "observed_nodes": "observed",
        "active_nodes": "active",
    }[variant]
    return {
        node["id"]
        for node in nodes
        if node[field]
    }


def _missing_edges(edges: list[dict], rate: float, window_id: str) -> list[dict]:
    """Nested, deterministic deletions; round once to a feasible whole-edge count."""
    if rate <= 0:
        return list(edges)

    def rank(edge: dict) -> bytes:
        first, second = sorted((edge["source"], edge["target"]))
        return hashlib.sha256(f"{window_id}:{first}:{second}".encode()).digest()

    remove = int(len(edges) * rate + 0.5)
    return sorted(edges, key=rank)[remove:]


def _value_range(values: list[float]) -> dict:
    return {
        "minimum": round(min(values), 4) if values else None,
        "maximum": round(max(values), 4) if values else None,
    }


def _temporal_metrics(approved_nodes: set[str], windows: list[dict]) -> dict:
    """Use raw edge counts; rounding before subtraction can change the last digit."""
    n = len(approved_nodes)
    possible = n * (n - 1) // 2
    edge_sets = [_edge_keys(approved_nodes, window["edges"]) for window in windows]
    densities = [len(edges) / possible for edges in edge_sets]
    persistence = [
        len(previous & current) / len(previous | current)
        for previous, current in zip(edge_sets, edge_sets[1:])
    ]
    return {
        "window_count": len(windows),
        "density_series": [
            {"window_index": index, "density": round(density, 4)}
            for index, density in enumerate(densities, 1)
        ],
        "density_change_first_to_last": (
            round(densities[-1] - densities[0], 4) if len(densities) >= 2 else None
        ),
        "edge_persistence_series": [
            {"window_index": index, "edge_jaccard": round(score, 4)}
            for index, score in enumerate(persistence, 2)
        ],
        "mean_edge_persistence": round(fsum(persistence) / len(persistence), 4) if persistence else None,
        "causal_interpretation_allowed": False,
    }


def analyze_group_network(payload: dict, policy: dict) -> dict:
    data = validate_group_network(payload, policy)
    nodes = data["nodes"]
    windows = data["windows"]
    thresholds = policy["minimum_privacy_thresholds"]
    approved_nodes = _boundary_nodes(nodes, "approved_cohort")
    latest_edges = windows[-1]["edges"]
    latest_approved_edges = _edges_within(approved_nodes, latest_edges)
    edge_threshold = int(thresholds["edges_per_window"])
    window_edge_counts = [
        len(_edges_within(approved_nodes, window["edges"])) for window in windows
    ]
    minimum_window_edge_count = min(window_edge_counts)
    insufficient_window_count = sum(1 for count in window_edge_counts if count < edge_threshold)
    missing_rate = float(data.get("expected_missing_edge_rate", 0))
    suppressed = (
        len(approved_nodes) < int(thresholds["nodes"])
        or insufficient_window_count > 0
        or missing_rate > float(thresholds["maximum_missing_edge_rate"])
    )
    if suppressed:
        return {
            "suppressed": True,
            "suppression_reason": "minimum_privacy_threshold_not_met",
            "aggregate_metrics": None,
            "boundary_sensitivity": [],
            "missingness_sensitivity": [],
            "temporal_change": {"window_count": len(windows), "density_series": []},
            "individual_metrics_included": False,
            "node_identifiers_included": False,
            "training_model": False,
            "causal_inference": False,
            "family_quality_inference": False,
            "participant_visible": False,
            "analysis_summary": {
                "privacy_state": "suppressed",
                "node_count": len(approved_nodes),
                "edge_count": len(latest_approved_edges),
                "window_count": len(windows),
                "minimum_window_edge_count": minimum_window_edge_count,
                "insufficient_window_count": insufficient_window_count,
                "density": None,
                "density_change_first_to_last": None,
                "boundary_density_range": {"minimum": None, "maximum": None},
                "missingness_density_range": {"minimum": None, "maximum": None},
                "summary_text": (
                    "合成群体未达到已登记的最小隐私阈值，聚合结果已抑制；"
                    f"{insufficient_window_count} 个窗口的边数不足。"
                ),
                "next_check_text": "先核对节点数、每窗口边数和预期缺失率，不生成个体输出。",
            },
            "boundary_notice": policy["boundary_notice"],
        }

    # Sensitivity slices may narrow the approved cohort, never expand it.
    # Omit sparse slices rather than exporting unstable metrics as zeros.
    aggregate = _aggregate(approved_nodes, latest_approved_edges, policy)
    boundary_sensitivity = []
    for variant in policy["boundary_variants"]:
        subset = approved_nodes & _boundary_nodes(nodes, variant)
        edges = _edges_within(subset, latest_approved_edges)
        if len(subset) < int(thresholds["nodes"]) or len(edges) < edge_threshold:
            continue
        metrics = aggregate if subset == approved_nodes else _aggregate(subset, edges, policy)
        boundary_sensitivity.append({"boundary": variant, "metrics": metrics})
    missingness_sensitivity = []
    for rate in policy["missingness_sensitivity_rates"]:
        edges = _missing_edges(latest_approved_edges, float(rate), windows[-1]["id"])
        if len(edges) < edge_threshold:
            continue
        removed = len(latest_approved_edges) - len(edges)
        metrics = aggregate if not removed else _aggregate(approved_nodes, edges, policy)
        missingness_sensitivity.append(
            {"removed_edge_rate": round(removed / len(latest_approved_edges), 4), "metrics": metrics}
        )
    omitted = (
        len(policy["boundary_variants"]) - len(boundary_sensitivity)
        + len(policy["missingness_sensitivity_rates"]) - len(missingness_sensitivity)
    )
    temporal_change = _temporal_metrics(approved_nodes, windows)
    mean_edge_persistence = temporal_change["mean_edge_persistence"]
    report = {
        "suppressed": False,
        "suppression_reason": None,
        "aggregate_metrics": aggregate,
        "boundary_sensitivity": boundary_sensitivity,
        "missingness_sensitivity": missingness_sensitivity,
        "temporal_change": temporal_change,
        "individual_metrics_included": False,
        "node_identifiers_included": False,
        "training_model": False,
        "causal_inference": False,
        "family_quality_inference": False,
        "participant_visible": False,
        "input_summary": {
            "node_count": len(approved_nodes),
            "window_count": len(windows),
            "expected_missing_edge_rate": missing_rate,
            "data_class": "synthetic",
        },
        "boundary_notice": policy["boundary_notice"],
    }
    boundary_densities = [item["metrics"]["density"] for item in boundary_sensitivity]
    missingness_densities = [item["metrics"]["density"] for item in missingness_sensitivity]
    report["analysis_summary"] = {
        "privacy_state": "available",
        "node_count": aggregate["node_count"],
        "edge_count": aggregate["edge_count"],
        "window_count": temporal_change["window_count"],
        "minimum_window_edge_count": minimum_window_edge_count,
        "insufficient_window_count": 0,
        "density": aggregate["density"],
        "average_clustering": aggregate["average_clustering"],
        "degree_centralization": aggregate["degree_centralization"],
        "mean_edge_persistence": mean_edge_persistence,
        "density_change_first_to_last": temporal_change["density_change_first_to_last"],
        "boundary_density_range": _value_range(boundary_densities if len(boundary_densities) >= 2 else []),
        "missingness_density_range": _value_range(missingness_densities if len(missingness_densities) >= 2 else []),
        "summary_text": (
            f"合成群体 {aggregate['node_count']} 个节点、{aggregate['edge_count']} 条边、"
            f"{temporal_change['window_count']} 个观察窗口；密度 {aggregate['density']}，"
            f"平均聚类系数 {aggregate['average_clustering']}，度中心势 {aggregate['degree_centralization']}"
            + (
                f"，相邻窗口连接平均重合 {mean_edge_persistence}"
                if mean_edge_persistence is not None
                else ""
            )
            + "；仅输出群体聚合描述。"
            + (f"已抑制 {omitted} 个低于隐私阈值的敏感性情景。" if omitted else "")
        ),
        "next_check_text": (
            "先核对各窗口时长与记录覆盖。边界和缺失情景仅针对末窗，按整数条边模拟移除，"
            "展示实际移除比例；相邻窗口的重合度按连边交集占并集的比例计算，不代表关系质量。"
        ),
    }
    report["analysis_digest"] = hashlib.sha256(
        json.dumps(
            report, ensure_ascii=False, sort_keys=True, separators=(",", ":")
        ).encode("utf-8")
    ).hexdigest()
    return report
