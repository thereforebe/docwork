# docwork-mcp: docwork 색인 읽기 전용 MCP 서버. 의존성은 requirements.txt 해시로 고정한다
# (requirements.in을 바꾸면 python:3.13-slim 안에서 pip-compile --generate-hashes로 다시 만든다).
FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir --root-user-action=ignore --require-hashes -r requirements.txt
COPY server.py .
USER 1000:1000
EXPOSE 8790
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "8790", "--workers", "1", "--no-access-log", \
     "--proxy-headers", "--forwarded-allow-ips", "127.0.0.1"]
