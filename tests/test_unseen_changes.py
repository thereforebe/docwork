"""tools/unseen_changes.py: 되돌려도 시험이 통과하는 변경만 짚는다."""
import datetime
import subprocess
import sys
from pathlib import Path

TOOL = Path(__file__).parents[1] / "tools/unseen_changes.py"


def run(folder: Path, before: str, after: str) -> subprocess.CompletedProcess:
    git = ["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.invalid"]
    subprocess.run([*git, "init", "-q"], check=True)
    (folder / "test.mjs").write_text("import {add} from './src/a.ts'; if (add(1, 2) !== 3) process.exit(1);\n")
    (folder / "src").mkdir()
    for text in (before, after):
        (folder / "src/a.ts").write_text(text, encoding="utf-8")
        subprocess.run([*git, "add", "."], check=True)
        subprocess.run([*git, "commit", "-qm", "x"], check=True)
    return subprocess.run([sys.executable, str(TOOL), "HEAD", "src", "--", "node", "--no-warnings", "test.mjs"], cwd=folder, capture_output=True, encoding="utf-8")


def test_reports_only_changes_no_test_sees(tmp_path):
    after = "// 설명\nexport const add = (a: number, b: number): number => a + b;\n\nexport const other = 2;\n"
    result = run(tmp_path, "// 말\nexport const add = (a: any, b: any) => a - b;\n\nexport const other = 1;\n", after)
    assert result.returncode == 1, result.stderr
    assert "안 보는 변경  src/a.ts:4" in result.stdout and "제품 변경 2곳 중 시험이 보지 않는 것 1곳" in result.stdout


def test_types_comments_and_dated_exemptions_pass(tmp_path):
    until = datetime.date.today() + datetime.timedelta(days=1)
    before = "export const add = (a: any, b: any) => a + b; // 말\n\nexport const other = 1;\n"
    after = f"export const add = (a: number, b: number) => a + b; // 가나다 {'가' * 40000}\n\nexport const other = 2; // 시험 없음({until}까지): 화면에만 보인다\n"
    assert run(tmp_path, before, after).returncode == 0


def test_an_expired_exemption_is_reported(tmp_path):
    before = "export const add = (a: any, b: any) => a + b;\n\nexport const other = 1;\n"
    assert run(tmp_path, before, before.replace("other = 1;", "other = 2; // 시험 없음(2026-01-01까지): 지난 까닭")).returncode == 1
