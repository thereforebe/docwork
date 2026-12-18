import pytest

from tools.package_nas import render, settings

BASE = {"DOCWORK_SOURCE_DIR": "/volume9/virtual", "DOCWORK_STATE_DIR": "/volume9/state", "DOCWORK_UID": "1100",
        "DOCWORK_GID": "100", "DOCWORK_BIND_IP": "127.0.0.1", "DOCWORK_PORT": "8787", "DOCWORK_GROUPS": "101"}


def test_render_fixed_values_and_env_file():
    compose = render(BASE, "abc1234")
    assert "${" not in compose
    assert 'user: "1100:100"' in compose and '- "101"' in compose
    assert '"127.0.0.1:8787:8787"' in compose and "env_file: private/nas.env" in compose
    assert "image: docwork-web:nas" in compose and "DOCWORK_PASSWORD_HASH" not in compose
    # NAS never builds: DSM's build must not rebuild the app folder's old code over the deployed image
    assert "build:" not in compose and "abc1234" in compose


def test_settings_rejects_hash_and_missing(tmp_path):
    path = tmp_path / "nas.env"
    path.write_text("\n".join(f"{k}={v}" for k, v in BASE.items()) + "\nDOCWORK_PASSWORD_HASH='scrypt$x$y'\n", encoding="utf-8")
    with pytest.raises(SystemExit):
        settings(path)
    path.write_text("DOCWORK_UID=1\n", encoding="utf-8")
    with pytest.raises(SystemExit):
        settings(path)


def test_read_network_only_when_set_and_token_hash_rejected(tmp_path):
    assert "networks:" not in render(BASE, "abc1234")
    compose = render({**BASE, "DOCWORK_READ_SUBNET": "172.31.87.0/29", "DOCWORK_READ_IP": "172.31.87.2"}, "abc1234")
    assert "internal: true" in compose and "ipv4_address: 172.31.87.2" in compose and "subnet: 172.31.87.0/29" in compose
    assert "name: docwork-read" in compose and "default: {}" in compose
    path = tmp_path / "nas.env"
    path.write_text("\n".join(f"{k}={v}" for k, v in BASE.items()) + "\nDOCWORK_READ_TOKEN_HASH=" + "a" * 64 + "\n", encoding="utf-8")
    with pytest.raises(SystemExit):
        settings(path)
