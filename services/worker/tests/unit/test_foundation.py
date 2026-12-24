import json
import logging
import sys

import pytest

from batchid_worker.__main__ import main
from batchid_worker.config import ConfigError, load_config
from batchid_worker.logs import JsonFormatter

ENV = {
    "DATABASE_URL": "postgresql://user:s3cret@localhost:5432/app",
    "STORAGE_ENDPOINT": "https://storage.example",
    "STORAGE_BUCKET": "photos",
    "STORAGE_ACCESS_KEY_ID": "id-s3cret",
    "STORAGE_SECRET_ACCESS_KEY": "key-s3cret",
}


def test_loads_valid_config_and_hides_secrets() -> None:
    config = load_config({**ENV, "LOG_LEVEL": "warn"})
    assert config.log_level == "WARNING"
    assert "s3cret" not in repr(config)


@pytest.mark.parametrize(
    ("change", "name"),
    [
        *(({name: ""}, name) for name in ENV),
        ({"DATABASE_URL": "mysql://user:s3cret@localhost/app"}, "DATABASE_URL"),
        ({"STORAGE_ENDPOINT": "http://storage.example"}, "STORAGE_ENDPOINT"),
        ({"LOG_LEVEL": "loud"}, "LOG_LEVEL"),
    ],
)
def test_rejects_invalid_config(change: dict[str, str], name: str) -> None:
    with pytest.raises(ConfigError, match=name) as error:
        load_config({**ENV, **change})
    assert "s3cret" not in str(error.value)


def test_allows_plain_http_storage_only_in_development() -> None:
    load_config({**ENV, "STORAGE_ENDPOINT": "http://127.0.0.1:3001/storage", "APP_ENV": "development"})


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
    for name, value in {**ENV, "DATABASE_URL": "postgresql://user:s3cret@127.0.0.1:1/app"}.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("LOG_LEVEL", "info")
    assert main(["check"]) == 1
    output = capsys.readouterr().out
    assert "database check failed" in output
    assert "s3cret" not in output
