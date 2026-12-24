import json
import logging
import sys

import pytest

from batchid_worker.__main__ import check
from batchid_worker.config import ConfigError, load_config
from batchid_worker.logs import JsonFormatter

URL = "postgresql://user:s3cret@localhost:5432/app"


def test_loads_valid_config_and_hides_password() -> None:
    config = load_config({"DATABASE_URL": URL, "LOG_LEVEL": "warn"})
    assert config.log_level == "WARNING"
    assert "s3cret" not in repr(config)


@pytest.mark.parametrize(
    ("env", "name"),
    [
        ({}, "DATABASE_URL"),
        ({"DATABASE_URL": "mysql://user:s3cret@localhost/app"}, "DATABASE_URL"),
        ({"DATABASE_URL": URL, "LOG_LEVEL": "loud"}, "LOG_LEVEL"),
    ],
)
def test_rejects_invalid_config(env: dict[str, str], name: str) -> None:
    with pytest.raises(ConfigError, match=name) as error:
        load_config(env)
    assert "s3cret" not in str(error.value)


def test_logs_are_json_with_stack_traces() -> None:
    try:
        raise ValueError("boom")
    except ValueError:
        record = logging.LogRecord("x", logging.ERROR, "", 0, "failed %s", ("job",), sys.exc_info())
    entry = json.loads(JsonFormatter().format(record))
    assert entry["msg"] == "failed job"
    assert entry["level"] == "error"
    assert "ValueError: boom" in entry["stack"]


def test_check_reports_unreachable_database(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql://user:s3cret@127.0.0.1:1/app")
    monkeypatch.setenv("LOG_LEVEL", "info")
    assert check() == 1
    output = capsys.readouterr().out
    assert "database check failed" in output
    assert "s3cret" not in output
