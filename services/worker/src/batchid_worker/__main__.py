"""Command line entry point: python -m batchid_worker check"""

import argparse
import asyncio
import logging
import os
import sys

import asyncpg

from .config import ConfigError, load_config
from .db import ping_database
from .logs import configure_logging

logger = logging.getLogger("batchid_worker")


def check() -> int:
    """Verify the configuration and the database connection."""
    try:
        config = load_config(os.environ)
    except ConfigError as error:
        print(f"Invalid environment configuration: {error}", file=sys.stderr)
        return 2
    configure_logging(config.log_level)
    try:
        asyncio.run(ping_database(config.database_url))
    except (OSError, TimeoutError, ValueError, asyncpg.PostgresError, asyncpg.InterfaceError) as error:
        # Only the type is logged: the message can include connection details.
        logger.error("database check failed: %s", type(error).__name__)
        return 1
    logger.info("configuration and database are ready")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="batchid_worker")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check", help=check.__doc__)
    parser.parse_args()
    return check()


if __name__ == "__main__":
    sys.exit(main())
