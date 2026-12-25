"""
Stove Regulation - JavaScript Compactor

Préparation des scripts Shelly pour la production.

Version : 0.0.1
"""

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
        print(f"ERROR: Invalid UTF-8 encoding: {PRIMARY_SOURCE}",file=sys.stderr)
        return 1

    except OSError as error:
        print(f"ERROR: Unable to read source file: {error}",file=sys.stderr)
        return 1

    print(f"Source file : {PRIMARY_SOURCE}")
    print(f"Source size : {len(source_bytes)} bytes")
    print("Encoding    : UTF-8")
    print("Status      : OK")

    return 0

if __name__ == "__main__":
    sys.exit(main())