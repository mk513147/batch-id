"""Command line entry point: python -m batchid_worker {check,run}"""

import argparse
import asyncio
import logging
import os
import signal
import sys

from .config import Config, ConfigError, load_config
from .db import connect
from .logs import configure_logging
from .runner import DATABASE_ERRORS, run_worker
from .storage import STORAGE_ERRORS, S3Storage

logger = logging.getLogger("batchid_worker")


async def check(config: Config) -> int:
    """Verify the configuration, the database and the storage connection."""
    try:
        db = await connect(config.database_url)
        await db.close()
        await S3Storage(config.storage).check()
    except (*DATABASE_ERRORS, *STORAGE_ERRORS, ValueError) as error:
        # Only the type is logged: the message can include connection details.
        part = "storage" if isinstance(error, STORAGE_ERRORS) else "database"
        logger.error("%s check failed: %s", part, type(error).__name__)
        return 1
    logger.info("configuration, database and storage are ready")
    return 0


async def run(config: Config) -> int:
    """Process jobs until stopped."""
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for name in (signal.SIGINT, signal.SIGTERM):
        signal.signal(name, lambda *_: loop.call_soon_threadsafe(stop.set))
    await run_worker(config, stop)
    return 0


COMMANDS = {"check": check, "run": run}


def main(arguments: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="batchid_worker")
    commands = parser.add_subparsers(dest="command", required=True)
    for name, command in COMMANDS.items():
        commands.add_parser(name, help=command.__doc__)
    options = parser.parse_args(arguments)
    try:
        config = load_config(os.environ)
    except ConfigError as error:
        print(f"Invalid environment configuration: {error}", file=sys.stderr)
        return 2
    configure_logging(config.log_level)
    return asyncio.run(COMMANDS[options.command](config))


if __name__ == "__main__":
    sys.exit(main())
