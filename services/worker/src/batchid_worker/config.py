"""Environment configuration. Error messages name variables but never echo their values."""

from collections.abc import Mapping
from dataclasses import dataclass, field
from urllib.parse import urlsplit

LOG_LEVELS = {
    "trace": "DEBUG",
    "debug": "DEBUG",
    "info": "INFO",
    "warn": "WARNING",
    "error": "ERROR",
    "fatal": "CRITICAL",
}


class ConfigError(Exception):
    """The environment is missing a required value or has an invalid one."""


@dataclass(frozen=True)
class StorageConfig:
    endpoint: str
    bucket: str
    access_key_id: str = field(repr=False)
    secret_access_key: str = field(repr=False)


@dataclass(frozen=True)
class Config:
    # Left out of repr() because it contains the password.
    database_url: str = field(repr=False)
    storage: StorageConfig
    log_level: str


def load_config(env: Mapping[str, str]) -> Config:
    problems: list[str] = []

    def required(name: str) -> str:
        value = env.get(name, "")
        if not value:
            problems.append(f"{name} is required")
        return value

    database_url = required("DATABASE_URL")
    if database_url and urlsplit(database_url).scheme not in ("postgres", "postgresql"):
        problems.append("DATABASE_URL must be a postgresql:// URL")

    storage = StorageConfig(
        endpoint=required("STORAGE_ENDPOINT"),
        bucket=required("STORAGE_BUCKET"),
        access_key_id=required("STORAGE_ACCESS_KEY_ID"),
        secret_access_key=required("STORAGE_SECRET_ACCESS_KEY"),
    )
    # Like the API, production rules apply unless development is chosen explicitly.
    schemes = ("http", "https") if env.get("APP_ENV") == "development" else ("https",)
    if storage.endpoint and urlsplit(storage.endpoint).scheme not in schemes:
        problems.append(f"STORAGE_ENDPOINT must use {' or '.join(schemes)}")

    # The API and the worker share one LOG_LEVEL, which uses the API's names.
    log_level = LOG_LEVELS.get(env.get("LOG_LEVEL", "info"))
    if log_level is None:
        problems.append(f"LOG_LEVEL must be one of: {', '.join(LOG_LEVELS)}")

    if problems or log_level is None:
        raise ConfigError("; ".join(problems))
    return Config(database_url=database_url, storage=storage, log_level=log_level)
