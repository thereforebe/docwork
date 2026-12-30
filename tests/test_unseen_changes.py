"""tools/unseen_changes.py: 되돌려도 시험이 통과하는 변경만 짚는다."""
import datetime
import runpy
import subprocess
import sys
import time
from pathlib import Path

TOOL = Path(__file__).parents[1] / "tools/unseen_changes.py"


def run(folder: Path, before: str, after: str) -> subprocess.CompletedProcess:
    git = ["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.invalid"]
    subprocess.run([*git, "init", "-q"], check=True)
    (folder / "test.mjs").write_text("import {add} from './src/a.ts'; if (add(1, 2) !== 3) process.exit(1);\n")
    (folder / "src").mkdir(exist_ok=True)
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


def test_a_python_docstring_is_not_a_change():
    # 최근 도구 PR 8개를 다시 재니 docstring만 바꾼 곳 셋이 '안 보는 변경'으로 걸렸다(#166·#175)
    runs = runpy.run_path(str(TOOL))["runs"]
    code = '"""{0}"""\ndef f():\n    """{0}"""\n    return {1}\n'
    assert runs("a.py", code.format("앞", 1)) == runs("a.py", code.format("뒤", 1)) != runs("a.py", code.format("앞", 2))


def test_removing_unused_code_is_only_noted(tmp_path):
    before = "export const add = (a: any, b: any) => a + b;\n\nexport const unused = 1;\n"
    result = run(tmp_path, before, before.replace("\nexport const unused = 1;\n", ""))
    assert result.returncode == 0 and "보지 않는 삭제 1곳" in result.stdout


def test_a_comment_inside_a_line_is_not_a_change(tmp_path):
    before = "export const add = (a: any, b: any) => a + b;\n\nexport const other = () => { try { add(1, 1); } catch {/* one */} };\n"
    assert run(tmp_path, before, before.replace("one", "two")).returncode == 0


def test_a_seen_change_does_not_stay_reverted_for_the_next_one(tmp_path):
    # 사본은 셋뿐이라 덩어리가 더 많으면 다시 쓴다
    rest = "".join(f"\nexport const v{i} = 1;\n" for i in range(7))
    result = run(tmp_path, "export const add = (a: any, b: any) => a - b;\n" + rest, "export const add = (a: any, b: any) => a + b;\n" + rest.replace("= 1;", "= 2;"))
    assert "제품 변경 8곳 중 시험이 보지 않는 것 7곳, 판정하지 못한 것 0곳" in result.stdout, result.stdout + result.stderr


def test_a_failing_baseline_stops_and_shows_why(tmp_path):
    result = run(tmp_path, "export const add = 1;\n", "export const add = () => { throw new Error('까닭'); };\n")
    assert result.returncode == 2 and "까닭" in result.stderr


def test_a_revert_that_breaks_the_syntax_is_only_noted(tmp_path):
    before = "export const add = (a: any, b: any) => {\n  a;\n  return a + b + 1;\n};\n"
    after = "export const add = (a: any, b: any) => {\n  if (b) {\n  a;\n  }\n  return a + b;\n};\n"
    result = run(tmp_path, before, after)
    assert result.returncode == 0, result.stdout
    assert "판정하지 못한 것 2곳" in result.stdout  # 여는 괄호와 닫는 괄호가 다른 덩어리다


def test_a_test_that_never_ends_is_stopped_with_its_children(tmp_path):
    # 1f12e75의 한 줄을 되돌리자 시험이 끝나지 않아 CI를 90분 붙잡을 뻔했다
    assert runpy.run_path(str(TOOL))["finish"](["sh", "-c", "(sleep 3; touch late) & wait"], tmp_path, 0.5) is None
    time.sleep(3)
    assert not (tmp_path / "late").exists()


def test_an_expired_exemption_is_reported(tmp_path):
    before = "export const add = (a: any, b: any) => a + b;\n\nexport const other = 1;\n"
    result = run(tmp_path, before, before.replace("other = 1;", "other = 2; // 시험 없음(2026-01-01까지): 지난 까닭"))
    assert result.returncode == 1 and "기한이 지난 예외  src/a.ts:3" in result.stdout


def test_an_expired_exemption_quoted_in_a_test_is_not_reported(tmp_path):
    # editor/tests의 예시 문구 때문에 2027-02-01부터 코드 PR의 CI가 모두 실패할 뻔했다
    (tmp_path / "src/tests").mkdir(parents=True)
    (tmp_path / "src/tests/b.mjs").write_text("// 시험 없음(2026-01-01까지): 예시\n", encoding="utf-8")
    before = "export const add = (a: any, b: any) => a - b;\n"
    assert run(tmp_path, before, before.replace("-", "+")).returncode == 0
