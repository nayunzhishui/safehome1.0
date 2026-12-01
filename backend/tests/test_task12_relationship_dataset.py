"""W6-01 keeps retired offline relationship analysis outside the runtime."""

import ast
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]


def test_retired_relationship_dataset_is_not_a_runtime_dependency():
    assert not (PROJECT_ROOT / "analysis").exists()
    forbidden = []
    for source in (PROJECT_ROOT / "backend").rglob("*.py"):
        if "tests" in source.parts:
            continue
        for node in ast.walk(ast.parse(source.read_text(encoding="utf-8-sig"))):
            modules = [node.module or ""] if isinstance(node, ast.ImportFrom) else (
                [alias.name for alias in node.names] if isinstance(node, ast.Import) else []
            )
            forbidden.extend((str(source), module) for module in modules
                             if module == "analysis" or module.startswith("analysis."))
    assert not forbidden


def test_relationship_analysis_dependencies_stay_out_of_production():
    requirements = (PROJECT_ROOT / "backend/requirements-prod.txt").read_text(encoding="utf-8")
    packages = {line.split("==")[0].strip().lower() for line in requirements.splitlines()
                if line.strip() and not line.startswith("#")}
    assert not packages & {"pandas", "numpy", "scipy", "scikit-learn", "pytest"}
