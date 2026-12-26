import hashlib
import json
import os

os.environ.update(MCP_CLIENT_TOKEN_HASH=hashlib.sha256(b"client").hexdigest(), DOCWORK_URL="http://docwork.test",
                  DOCWORK_READ_TOKEN="read", MCP_ALLOWED_HOSTS="mcp.test")

import httpx
import pytest
from mcp import Client

import server

ID = "a" * 64
seen = []


def docwork(request: httpx.Request) -> httpx.Response:
    seen.append(request)
    assert request.headers["authorization"] == "Bearer read"
    if request.url.path == "/api/search":
        results = [{"id": ID, "path": f"정책/{i}.hwpx", "name": f"{i}.hwpx", "status": "ready", "mtime": 1765900000.0,
                    "contexts": ["가", "나", "다"]} for i in range(12)]
        return httpx.Response(200, json={"total": 12, "results": results, "limited": False, "offset": 0, "next_offset": None})
    if request.url.params.get("offset") == "9":
        return httpx.Response(404, json={"detail": "문서를 찾을 수 없습니다"})
    if request.url.params.get("offset") == "7":
        raise httpx.ReadTimeout("시간 초과", request=request)
    if request.url.params.get("offset") == "8":
        return httpx.Response(401, json={"detail": "읽기 토큰을 확인하세요"})
    return httpx.Response(200, json={"id": ID, "path": "a.hwpx", "name": "a.hwpx", "status": "ready", "error": "",
                                     "mtime": 0, "indexed_at": 0, "total_chars": 7, "offset": 0, "text": "가나다",
                                     "next_offset": 3})


@pytest.fixture(autouse=True)
def mock_docwork(monkeypatch):
    seen.clear()
    monkeypatch.setattr(server, "docwork", httpx.Client(base_url="http://docwork.test", headers=server.docwork.headers,
                                                        transport=httpx.MockTransport(docwork)))


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.mark.anyio
async def test_search_maps_parameters_and_cuts_to_limit():
    async with Client(server.mcp) as client:
        result = await client.call_tool("docwork_search", {"query": "예산", "ext": ["hwp", "pdf"], "modified_from": "2026-12-01",
                                                           "offset": 0, "limit": 5})
    params = seen[0].url.params
    assert (params["q"], params["content"], params["ext"], params["modified_from"], params["offset"]) == ("예산", "true", "hwp,pdf", "2026-12-01", "0")
    assert (params["sort"], params["desc"], params["limit"]) == ("mtime", "true", "5")
    body = result.structured_content
    assert len(body["results"]) == 5 and body["next_offset"] == 5 and body["total"] == 12
    assert body["results"][0]["snippets"] == ["가", "나"] and body["results"][0]["modified"] == "2025-12-17"
    async with Client(server.mcp) as client:
        names = await client.call_tool("docwork_search", {"query": "예산", "in_text": False, "offset": 10, "limit": 5})
    assert "content" not in seen[1].url.params and names.structured_content["next_offset"] is None
    assert "path" not in seen[0].url.params and seen[1].url.params["path"] == "true"


@pytest.mark.anyio
async def test_read_maps_max_chars_and_passes_errors():
    async with Client(server.mcp) as client:
        result = await client.call_tool("docwork_read", {"id": ID, "max_chars": 3})
        assert seen[0].url.path == f"/api/documents/{ID}/text" and seen[0].url.params["limit"] == "3"
        assert result.structured_content["text"] == "가나다" and result.structured_content["next_offset"] == 3
        missing = await client.call_tool("docwork_read", {"id": ID, "offset": 9})
        assert missing.is_error and "문서를 찾을 수 없습니다" in missing.content[0].text
        token = await client.call_tool("docwork_read", {"id": ID, "offset": 8})
        assert token.is_error and "읽기 토큰" in token.content[0].text
        down = await client.call_tool("docwork_read", {"id": ID, "offset": 7})
        assert down.is_error and "docwork에 연결하지 못했습니다(ReadTimeout)" in down.content[0].text
        for bad in ({"id": "xyz"}, {"id": ID, "offset": 100_000_001}):
            assert (await client.call_tool("docwork_read", bad)).is_error and not seen[4:], bad


def test_client_token_and_host_are_checked():
    from starlette.testclient import TestClient
    call = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}})
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
               "MCP-Protocol-Version": "2025-06-18"}
    with TestClient(server.app, base_url="http://mcp.test") as client:
        for auth in ({}, {"Authorization": "Bearer wrong"}, {"Authorization": "Basic client"}, {"Authorization": "Bearer "}):
            assert client.post("/mcp", content=call, headers={**headers, **auth}).status_code == 401, auth
        ok = client.post("/mcp", content=call, headers={**headers, "Authorization": "Bearer client"})
        assert ok.status_code == 200, ok.text
        assert sorted(t["name"] for t in ok.json()["result"]["tools"]) == ["docwork_read", "docwork_search"]
        evil = {**headers, "Authorization": "Bearer client", "Host": "evil.test"}
        assert client.post("/mcp", content=call, headers=evil).status_code == 421
