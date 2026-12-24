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
class Config:
    # Left out of repr() because it contains the password.
    database_url: str = field(repr=False)
    log_level: str


def load_config(env: Mapping[str, str]) -> Config:
    problems: list[str] = []

    database_url = env.get("DATABASE_URL", "")
    if not database_url:
        problems.append("DATABASE_URL is required")
    elif urlsplit(database_url).scheme not in ("postgres", "postgresql"):
        problems.append("DATABASE_URL must be a postgresql:// URL")

    # The API and the worker share one LOG_LEVEL, which uses the API's names.
    log_level = LOG_LEVELS.get(env.get("LOG_LEVEL", "info"))
    if log_level is None:
        problems.append(f"LOG_LEVEL must be one of: {', '.join(LOG_LEVELS)}")

    if problems or log_level is None:
        raise ConfigError("; ".join(problems))
    return Config(database_url=database_url, log_level=log_level)
