from pathlib import Path

from .base import ParsedDocument, ParseError
from .hwp import parse_hwp
from .hwpx import parse_hwpx
from .office import parse_docx, parse_pptx, parse_text, parse_xlsx
from .pdf import parse_pdf

_PARSERS = {
    ".pdf": parse_pdf,
    ".hwp": parse_hwp,
    ".hwpx": parse_hwpx,
    ".xlsx": parse_xlsx,
    ".docx": parse_docx,
    ".pptx": parse_pptx,
    ".txt": parse_text,
    ".md": parse_text,
}
# Opened, edited and saved in the web app; the other parsed formats are only indexed for search.
DOCUMENT_EXTENSIONS = (".hwp", ".hwpx", ".pdf")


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
