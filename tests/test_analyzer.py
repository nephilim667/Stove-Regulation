"""Vérifier les flux de l'analyseur Node.js depuis Python."""

import json
import subprocess
from pathlib import Path

import pytest

ANALYZER = Path(__file__).resolve().parents[1] / "tools" / "analyze.cjs"


def run_analyzer(data: bytes) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(["node", str(ANALYZER)], input=data, capture_output=True, timeout=10)


def test_analyzer_multiline(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    source = "\nlet seuil = 5;\r\nlet température = 75;"
    result = run_analyzer(source.encode("utf-8"))

    assert result.returncode == 0, result.stderr
    assert result.stderr == b""
    ast = json.loads(result.stdout.decode("utf-8"))
    assert ast["type"] == "Program"
    assert ast["end"] == len(source.encode("utf-16-le")) // 2
    declarations = [node["declarations"][0] for node in ast["body"]]
    assert [(item["id"]["name"], item["init"]["value"]) for item in declarations] == [("seuil", 5), ("température", 75)]


@pytest.mark.parametrize("data", [b"let seuil = ;", b"// \xff"])
def test_analyzer_rejects_invalid_input(data):
    result = run_analyzer(data)

    assert result.returncode == 1
    assert result.stdout == b""
    assert result.stderr.strip()
