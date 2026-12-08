from dataclasses import dataclass
from pathlib import Path


@dataclass
class ParsedDocument:
    path: Path
    text: str


class ParseError(Exception):
    """Raised when a document cannot be opened or its text extracted."""


class EncryptedDocumentError(ParseError):
    """Body text is encrypted (password or distribution document); no readable text."""

    distribution = False  # True for a distribution document, so callers can word the notice
