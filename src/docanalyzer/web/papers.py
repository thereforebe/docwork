"""연구논문 검색·선별표: PubMed·KCI 결과를 프로젝트별로 모으고 판정·추출 항목을 기록한다."""
from urllib.parse import urlencode
import csv
import io
import json
import re
import time
import xml.etree.ElementTree as ET

from .index import normalized
from .remote import DAY, RemoteCache, RemoteError, http_fetch

EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/"
KCI = "https://open.kci.go.kr/po/openapi/openApiSearch.kci"
DECISIONS = ("", "include", "maybe", "exclude")
NUMBER = re.compile(r"[-+]?\d[\d,]*(\.\d+)?")
STAGES = ("초록검토", "원문검토", "완료")
EDITABLE = ("decision", "stage", "reason", "country", "population", "design", "outcome", "limitation", "note")
COLUMNS = ("source", "source_id", "doi", "title", "authors", "journal", "year", "url", "decision", "stage", "reason",
           "country", "population", "design", "outcome", "limitation", "note", "cited_by", "open_access",
           "author_countries", "abstract")
OPENALEX = "https://api.openalex.org/works"
SCHEMA = """
CREATE TABLE IF NOT EXISTS paper_projects (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, query TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    created REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS papers (
    id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, source TEXT NOT NULL, source_id TEXT NOT NULL,
    dedupe_key TEXT NOT NULL, doi TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, authors TEXT NOT NULL DEFAULT '',
    journal TEXT NOT NULL DEFAULT '', year TEXT NOT NULL DEFAULT '', abstract TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '', decision TEXT NOT NULL DEFAULT '', stage TEXT NOT NULL DEFAULT '초록검토',
    reason TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '', population TEXT NOT NULL DEFAULT '',
    design TEXT NOT NULL DEFAULT '', outcome TEXT NOT NULL DEFAULT '', limitation TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '', updated REAL NOT NULL, UNIQUE(project_id, dedupe_key)
);
"""


def dedupe_key(doi: str, title: str, year: str) -> str:
    doi = doi.strip().lower().removeprefix("https://doi.org/")
    return "doi:" + doi if doi else "title:" + re.sub(r"\W+", "", normalized(title)) + ":" + year


def text_of(node) -> str:
    return " ".join("".join(node.itertext()).split()) if node is not None else ""


def parse_pubmed(data: bytes) -> dict:
    records = []
    for article in ET.fromstring(data).iter("PubmedArticle"):
        citation = article.find("MedlineCitation")
        info = citation.find("Article")
        pmid = text_of(citation.find("PMID"))
        doi = text_of(info.find("ELocationID[@EIdType='doi']")) or \
            text_of(article.find("PubmedData/ArticleIdList/ArticleId[@IdType='doi']"))
        date = info.find("Journal/JournalIssue/PubDate")
        year = text_of(date.find("Year")) if date is not None else ""
        if not year and date is not None:
            year = text_of(date.find("MedlineDate"))[:4]
        authors = []
        for author in info.findall("AuthorList/Author"):
            name = " ".join(filter(None, (text_of(author.find("LastName")), text_of(author.find("Initials")))))
            authors.append(name or text_of(author.find("CollectiveName")))
        sections = []
        for part in info.findall("Abstract/AbstractText"):
            label = part.get("Label")
            sections.append(f"{label}: {text_of(part)}" if label else text_of(part))
        records.append({"source": "PubMed", "source_id": pmid, "doi": doi, "title": text_of(info.find("ArticleTitle")),
                        "authors": "; ".join(filter(None, authors)), "journal": text_of(info.find("Journal/Title")),
                        "year": year, "abstract": "\n".join(sections),
                        "url": f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/"})
    return {"records": records}


def parse_esearch(data: bytes) -> dict:
    body = json.loads(data)
    result = body.get("esearchresult") if isinstance(body, dict) else None
    if not isinstance(result, dict) or "idlist" not in result:  # a used-up quota or a bad query answers 200 with an error text
        reason = result.get("ERROR") if isinstance(result, dict) else body.get("error") if isinstance(body, dict) else ""
        raise RemoteError(f"PubMed 응답: {reason or '검색 결과가 없는 응답입니다'}")
    return body


def _first(node, *names) -> str:
    """KCI element names vary between records; take the first non-empty match anywhere under the node."""
    for name in names:
        for found in node.iter(name):
            value = text_of(found)
            if value:
                return value
    return ""


def parse_kci(data: bytes) -> dict:
    root = ET.fromstring(data)
    message = _first(root, "resultMsg")
    records = []
    for record in root.iter("record"):
        doi = _first(record, "doi")
        article_id = record.find("articleInfo").get("article-id", "") if record.find("articleInfo") is not None else ""
        authors = [text_of(author) for author in record.iter("author") if text_of(author)]
        records.append({"source": "KCI", "source_id": article_id or doi, "doi": doi,
                        "title": _first(record, "article-title", "title"), "authors": "; ".join(authors),
                        "journal": _first(record, "journal-name", "journalName"),
                        "year": _first(record, "pub-year", "pubYear")[:4],
                        "abstract": _first(record, "abstract"),
                        "url": _first(record, "url") or (f"https://www.kci.go.kr/kciportal/ci/sereArticleSearch/ciSereArtiView.kci?sereArticleSearchBean.artiId={article_id}" if article_id else "")})
    total = _first(root, "total")
    if not records and message and "정상" not in message:
        raise RemoteError(f"KCI 응답: {message}")
    return {"records": records, "total": int(total) if total.isdigit() else len(records)}


class Papers:
    def __init__(self, index, fetch=http_fetch, kci_key: str = "", ncbi_email: str = "", ncbi_key: str = "",
                 openalex_mailto: str = ""):
        self.index, self.cache = index, RemoteCache(index, fetch)
        self.kci_key, self.ncbi_email, self.ncbi_key = kci_key, ncbi_email, ncbi_key
        with index.connection() as db:
            db.executescript(SCHEMA)
            columns = {row[1] for row in db.execute("PRAGMA table_info(papers)")}
            for name, kind in (("cited_by", "INTEGER"), ("open_access", "TEXT NOT NULL DEFAULT ''"),
                               ("author_countries", "TEXT NOT NULL DEFAULT ''")):
                if name not in columns:  # additive columns for OpenAlex enrichment
                    db.execute(f"ALTER TABLE papers ADD COLUMN {name} {kind}")
        self.openalex_mailto = openalex_mailto

    def projects(self) -> list[dict]:
        with self.index.connection() as db:
            rows = db.execute("""SELECT p.*, count(a.id) AS total, sum(a.decision='include') AS included
                FROM paper_projects p LEFT JOIN papers a ON a.project_id=p.id GROUP BY p.id ORDER BY p.created DESC""").fetchall()
        return [dict(row) for row in rows]

    def create(self, name: str, query: str = "", note: str = "") -> dict:
        with self.index.connection() as db:
            cursor = db.execute("INSERT INTO paper_projects(name,query,note,created) VALUES(?,?,?,?)",
                                (name, query, note, time.time()))
        return {"id": cursor.lastrowid, "name": name, "query": query, "note": note}

    def rows(self, project: int, decision: str | None = None, stage: str | None = None) -> dict:
        where, args = ["project_id=?"], [project]
        if decision is not None:
            where.append("decision=?"); args.append(decision)
        if stage:
            where.append("stage=?"); args.append(stage)
        with self.index.connection() as db:
            info = db.execute("SELECT * FROM paper_projects WHERE id=?", (project,)).fetchone()
            if not info:
                raise RemoteError("프로젝트가 없습니다", 404)
            rows = db.execute(f"SELECT * FROM papers WHERE {' AND '.join(where)} ORDER BY year DESC, title", args).fetchall()
            counts = dict(db.execute("SELECT decision, count(*) FROM papers WHERE project_id=? GROUP BY decision", (project,)).fetchall())
        return {"project": dict(info), "papers": [dict(row) for row in rows], "counts": counts}

    def _pubmed(self, query: str, limit: int) -> tuple[list[dict], bool]:
        common = {"db": "pubmed", "tool": "docwork", **({"email": self.ncbi_email} if self.ncbi_email else {})}
        secret = {"api_key": self.ncbi_key} if self.ncbi_key else {}
        search = {**common, "term": query, "retmode": "json", "retmax": str(limit), "sort": "relevance"}
        found = self.cache.get("pubmed:search?" + urlencode(search), EUTILS + "esearch.fcgi?" + urlencode({**search, **secret}),
                               DAY, parse_esearch, "PubMed에 연결하지 못했습니다", "esearchresult")
        ids, stale = found.get("esearchresult", {}).get("idlist", []), found.get("_stale", False)
        records = []
        for start in range(0, len(ids), 100):
            if start:
                time.sleep(0.34)  # NCBI allows 3 requests per second without a key
            fetch = {**common, "id": ",".join(ids[start:start + 100]), "retmode": "xml"}
            body = self.cache.get("pubmed:fetch?" + urlencode(fetch), EUTILS + "efetch.fcgi?" + urlencode({**fetch, **secret}),
                                  DAY, parse_pubmed, "PubMed에 연결하지 못했습니다")
            records += body["records"]
            stale = stale or body.get("_stale", False)
        return records, stale

    def _kci(self, query: str, field: str, limit: int) -> tuple[list[dict], bool]:
        if not self.kci_key:
            raise RemoteError("KCI 인증키(DOCWORK_KCI_KEY)가 설정되지 않았습니다", 404)
        records, page, stale = [], 1, False
        while len(records) < limit:
            params = {"apiCode": "articleSearch", field: query, "page": str(page), "displayCount": "100"}
            body = self.cache.get("kci:search?" + urlencode(sorted(params.items())), KCI + "?" + urlencode({"key": self.kci_key, **params}),
                                  DAY, parse_kci, "KCI에 연결하지 못했습니다")
            records += body["records"]
            stale = stale or body.get("_stale", False)
            # Some deployments return 10 records whatever displayCount says, so page until the total is reached.
            if not body["records"] or len(records) >= body.get("total", 0):
                break
            page += 1
        return records[:limit], stale

    def import_(self, project: int, source: str, query: str, field: str = "title", limit: int = 100) -> dict:
        created = self.rows(project)["project"]["created"]  # 404 for unknown projects
        records, stale = self._pubmed(query, limit) if source == "pubmed" else self._kci(query, field, limit)
        added = 0
        with self.index.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            # The project may be deleted during the fetch and its id reused by a new one; `created` tells them apart.
            same = db.execute("SELECT 1 FROM paper_projects WHERE id=? AND created=?", (project, created)).fetchone()
            if not same:
                raise RemoteError("가져오는 동안 프로젝트가 삭제되었습니다", 404)
            for record in records:
                if not record["title"]:
                    continue
                cursor = db.execute(f"""INSERT OR IGNORE INTO papers(project_id, dedupe_key, updated, {', '.join(COLUMNS[:8])}, abstract)
                    VALUES(?,?,?,{','.join('?' * 8)},?)""",
                    (project, dedupe_key(record["doi"], record["title"], record["year"]), time.time(),
                     *(record[key] for key in COLUMNS[:8]), record["abstract"]))
                added += cursor.rowcount
            db.execute("UPDATE paper_projects SET query=? WHERE id=?", (query, project))
        return {"found": len(records), "added": added, "duplicates": len(records) - added, "stale": stale}

    def update(self, paper: int, changes: dict) -> dict:
        changes = {key: str(value)[:2000] for key, value in changes.items() if key in EDITABLE}
        if "decision" in changes and changes["decision"] not in DECISIONS or "stage" in changes and changes["stage"] not in STAGES:
            raise RemoteError("판정·단계 값을 확인하세요", 400)
        if not changes:
            raise RemoteError("바꿀 항목이 없습니다", 400)
        with self.index.connection() as db:
            cursor = db.execute(f"UPDATE papers SET {', '.join(f'{key}=?' for key in changes)}, updated=? WHERE id=?",
                                (*changes.values(), time.time(), paper))
            if not cursor.rowcount:
                raise RemoteError("논문이 없습니다", 404)
            return dict(db.execute("SELECT * FROM papers WHERE id=?", (paper,)).fetchone())

    def delete_project(self, project: int) -> dict:
        with self.index.connection() as db:
            papers = db.execute("DELETE FROM papers WHERE project_id=?", (project,)).rowcount
            if not db.execute("DELETE FROM paper_projects WHERE id=?", (project,)).rowcount:
                raise RemoteError("프로젝트가 없습니다", 404)
        return {"deleted": True, "papers": papers}

    def delete_paper(self, paper: int) -> dict:
        with self.index.connection() as db:
            if not db.execute("DELETE FROM papers WHERE id=?", (paper,)).rowcount:
                raise RemoteError("논문이 없습니다", 404)
        return {"deleted": True}

    def enrich(self, project: int) -> dict:
        """Fill citation count, open access and author countries from OpenAlex by DOI (50 DOIs per request)."""
        rows = [row for row in self.rows(project)["papers"] if row["doi"]]
        by_doi = {row["doi"].lower().removeprefix("https://doi.org/"): row for row in rows}
        dois, matched, updated, stale = list(by_doi), 0, 0, False
        for start in range(0, len(dois), 50):
            batch = dois[start:start + 50]
            params = {"filter": "doi:" + "|".join(batch), "per-page": "50",
                      "select": "doi,cited_by_count,open_access,authorships"}
            secret = {"mailto": self.openalex_mailto} if self.openalex_mailto else {}
            body = self.cache.get("openalex:" + urlencode(params), OPENALEX + "?" + urlencode({**params, **secret}),
                                  DAY, failure="OpenAlex에 연결하지 못했습니다(일일 호출 한도일 수 있습니다)")
            stale = stale or body.get("_stale", False)
            with self.index.connection() as db:
                for work in body.get("results", []):
                    row = by_doi.get(str(work.get("doi") or "").lower().removeprefix("https://doi.org/"))
                    if not row:
                        continue
                    matched += 1
                    countries = sorted({c for author in work.get("authorships", []) for c in author.get("countries", []) if c})
                    access = "OA" if (work.get("open_access") or {}).get("is_oa") else "비OA"
                    # Rows deleted during the fetch may have their id reused; the DOI check keeps other papers untouched.
                    cursor = db.execute("""UPDATE papers SET cited_by=?, open_access=?, author_countries=?,
                        country=CASE WHEN country='' THEN ? ELSE country END, updated=? WHERE id=? AND doi=?""",
                        (work.get("cited_by_count"), access, ", ".join(countries), ", ".join(countries), time.time(),
                         row["id"], row["doi"]))
                    updated += cursor.rowcount
        return {"with_doi": len(dois), "matched": matched, "updated": updated, "stale": stale}

    def csv(self, project: int) -> str:
        return to_csv(COLUMNS, self.rows(project)["papers"])


def to_csv(columns, rows, notes=()) -> str:
    """UTF-8 BOM CSV for Excel; cells that Excel would run as formulas are prefixed with a quote.
    Notes (source, warnings) follow a blank row, one quoted cell each, so commas in them stay in one cell."""
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(columns)
    for row in rows:
        values = [str(row.get(column, "") if isinstance(row, dict) else row[i]) for i, column in enumerate(columns)]
        writer.writerow(["'" + v if v[:1] in ("=", "+", "-", "@") and not NUMBER.fullmatch(v) else v for v in values])
    if notes:
        writer.writerow([])
        writer.writerows([note] for note in notes)
    return "﻿" + out.getvalue()
