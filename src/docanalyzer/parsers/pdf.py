from pathlib import Path

from pypdf import PdfReader

from .base import EncryptedDocumentError, ParsedDocument, ParseError


def parse_pdf(path: Path) -> ParsedDocument:
    try:
        reader = PdfReader(str(path))
        # An empty password opens PDFs that only restrict printing or copying; the rest have no readable text.
        if reader.is_encrypted and not reader.decrypt(""):
            raise EncryptedDocumentError(f"Password-protected PDF: {path}")
        pages = [page.extract_text() or "" for page in reader.pages]
    except EncryptedDocumentError:
        raise
    except Exception as e:
        raise ParseError(f"Failed to read PDF {path}: {e}") from e

    text = "\n".join(pages).encode("utf-8", "replace").decode("utf-8")
    return ParsedDocument(path=path, text=text)
