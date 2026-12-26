"""Tests du diagnostic des sources du compacteur."""

import codecs
import hashlib
from pathlib import Path

import pytest

from tools import compact


@pytest.mark.parametrize(
    ("data", "expected"),
    [
        (b"A\nB\n", "LF"),
        (b"A\r\nB\r\n", "CRLF"),
        (b"A\rB\r", "CR"),
        (b"A\r\nB\n", "MIXED"),
        (b"A\rB\n", "MIXED"),
        (b"A", "NONE"),
        (b"", "NONE"),
    ],
)
def test_line_endings(data, expected):
    assert compact.detect_line_endings(data) == expected


@pytest.mark.parametrize(("prefix", "bom"), [(b"", "NO"), (codecs.BOM_UTF8, "YES")])
def test_source_diagnostics(tmp_path, monkeypatch, capsys, prefix, bom):
    source = tmp_path / "Primary.js"
    text = "é\r\nB"
    data = prefix + text.encode("utf-8")
    source.write_bytes(data)
    monkeypatch.setattr(compact, "PRIMARY_SOURCE", source)

    assert compact.main() == 0
    output = capsys.readouterr()
    assert output.err == ""
    fields = {key.strip(): value.strip() for key, value in (line.split(":", 1) for line in output.out.splitlines() if ":" in line)}
    assert fields["Source size"] == f"{len(data)} bytes"
    assert fields["Characters"] == str(len(text))
    assert fields["Lines"] == "2"
    assert fields["UTF-8 BOM"] == bom
    assert fields["Line endings"] == "CRLF"
    assert fields["SHA-256"] == hashlib.sha256(data).hexdigest()
    assert source.read_bytes() == data


@pytest.mark.parametrize(("data", "message"), [(None, "Source file not found"), (b"\xff", "Invalid UTF-8 encoding")])
def test_source_error(tmp_path, monkeypatch, capsys, data, message):
    source = tmp_path / "Primary.js"
    if data is not None:
        source.write_bytes(data)
    monkeypatch.setattr(compact, "PRIMARY_SOURCE", source)

    assert compact.main() == 1
    output = capsys.readouterr()
    assert message in output.err
    assert "OK" not in output.out


def test_primary_source(monkeypatch, capsys):
    monkeypatch.chdir(Path(__file__).resolve().parent)
    assert compact.main() == 0
    assert "Primary.js" in capsys.readouterr().out
