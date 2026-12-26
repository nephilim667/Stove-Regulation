"""
Stove Regulation - JavaScript Compactor

Préparation des scripts Shelly pour la production.

Version : 0.0.3
"""

import codecs
import hashlib
import sys
from pathlib import Path

# ============================================================
# Project paths
# ============================================================

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SOURCE_DIR = PROJECT_ROOT / "src"
PRIMARY_SOURCE = SOURCE_DIR / "Primary.js"

# ============================================================
# Source file management
# ============================================================


def read_source(source_path: Path) -> bytes:
    """Read and validate a UTF-8 JavaScript source file."""

    source_bytes = source_path.read_bytes()

    # Validate UTF-8 encoding.
    source_bytes.decode("utf-8")

    return source_bytes


# ============================================================
# Source file analysis
# ============================================================


def detect_line_endings(source_bytes: bytes) -> str:
    """Identify the line endings used by the source file."""

    crlf_count = source_bytes.count(b"\r\n")
    lf_count = source_bytes.count(b"\n") - crlf_count
    cr_count = source_bytes.count(b"\r") - crlf_count

    if crlf_count > 0 and lf_count == 0 and cr_count == 0:
        return "CRLF"

    if lf_count > 0 and crlf_count == 0 and cr_count == 0:
        return "LF"

    if cr_count > 0 and crlf_count == 0 and lf_count == 0:
        return "CR"

    if crlf_count == 0 and lf_count == 0 and cr_count == 0:
        return "NONE"

    return "MIXED"


def display_source_info(source_path: Path, source_bytes: bytes) -> None:
    """Display the technical characteristics of the source file."""

    source_text = source_bytes.decode("utf-8-sig")

    has_bom = source_bytes.startswith(codecs.BOM_UTF8)
    line_endings = detect_line_endings(source_bytes)
    source_hash = hashlib.sha256(source_bytes).hexdigest()

    print(f"Source file : {source_path}")
    print(f"Source size : {len(source_bytes)} bytes")
    print(f"Characters  : {len(source_text)}")
    print(f"Lines       : {len(source_text.splitlines())}")
    print("Encoding    : UTF-8")
    print(f"UTF-8 BOM   : {'YES' if has_bom else 'NO'}")
    print(f"Line endings: {line_endings}")
    print(f"SHA-256     : {source_hash}")


# ============================================================
# Main
# ============================================================


def main() -> int:
    """Run the JavaScript compactor."""

    print("Stove Regulation - JavaScript Compactor")
    print("---------------------------------------")

    try:
        source_bytes = read_source(PRIMARY_SOURCE)

    except FileNotFoundError:
        print(f"ERROR: Source file not found: {PRIMARY_SOURCE}", file=sys.stderr)
        return 1

    except UnicodeDecodeError:
        print(f"ERROR: Invalid UTF-8 encoding: {PRIMARY_SOURCE}", file=sys.stderr)
        return 1

    except OSError as error:
        print(f"ERROR: Unable to read source file: {error}", file=sys.stderr)
        return 1

    display_source_info(PRIMARY_SOURCE, source_bytes)
    print("Status      : OK")

    return 0


if __name__ == "__main__":
    sys.exit(main())
