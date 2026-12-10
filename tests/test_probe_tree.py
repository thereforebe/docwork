from tools.probe_tree import main, missing_includes, volume


def _tree(root, with_doc):
    (root / "src").mkdir(parents=True)
    (root / "src/main.rs").write_text('const M: &str = include_str!("../mydocs/manual/a.md");\n')
    if with_doc:
        (root / "mydocs/manual").mkdir(parents=True)
        (root / "mydocs/manual/a.md").write_text("x")
    return root


def test_each_tree_gets_its_own_target_volume(tmp_path):
    # 2026-12-10: 순수 v0.9.2·이관 스택 두 트리가 한 볼륨을 써서 이관 스택 출력이 순수와 바이트 동일했다.
    assert volume(tmp_path / "pure") != volume(tmp_path / "mig")
    assert volume(tmp_path / "pure") == volume(tmp_path / "pure")


def test_missing_stripped_include_fails_with_path(tmp_path, capsys):
    # 2026-12-10: mydocs/를 뺀 원본 태그 트리 세 개가 빌드 몇 분 뒤 include_str! 오류로 멈췄다.
    tree = _tree(tmp_path / "t", with_doc=False)
    assert missing_includes(tree) == ["mydocs/manual/a.md"]
    assert main(["", str(tree)]) == 1
    assert "mydocs/manual/a.md" in capsys.readouterr().err


def test_complete_tree_prints_volume(tmp_path, capsys):
    tree = _tree(tmp_path / "t", with_doc=True)
    assert main(["", str(tree)]) == 0
    assert capsys.readouterr().out.strip() == volume(tree)
