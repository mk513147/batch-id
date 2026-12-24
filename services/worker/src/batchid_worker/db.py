import asyncpg

CONNECT_TIMEOUT_SECONDS = 5


async def ping_database(database_url: str) -> None:
    connection = await asyncpg.connect(database_url, timeout=CONNECT_TIMEOUT_SECONDS)
    try:
        await connection.execute("SELECT 1")
    finally:
        await connection.close()
