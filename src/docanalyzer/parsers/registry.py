from pathlib import Path

from .base import ParsedDocument, ParseError
from .hwp import parse_hwp
from .hwpx import parse_hwpx
from .pdf import parse_pdf

_PARSERS = {
    ".pdf": parse_pdf,
    ".hwp": parse_hwp,
    ".hwpx": parse_hwpx,
}


def parse_document(path: Path) -> ParsedDocument:
    parser = _PARSERS.get(path.suffix.lower())
    if parser is None:
        raise ParseError(f"Unsupported file type '{path.suffix}' for {path}")
    try:
        return parser(path)
    except ParseError:
        raise
    except Exception as e:
        # Callers handle ParseError only; any other parser failure on a damaged file means the same.
        raise ParseError(f"Failed to parse {path}: {type(e).__name__}: {e}") from e


def supported_extensions() -> list[str]:
    return sorted(_PARSERS)
