"""Private file storage through the S3 API: Cloudflare R2, or its local simulation in development."""

import asyncio
from typing import Protocol

import boto3
from botocore.config import Config as BotoConfig
from botocore.exceptions import BotoCoreError, ClientError

from .config import StorageConfig

STORAGE_ERRORS = (BotoCoreError, ClientError)


class Storage(Protocol):
    async def read(self, key: str) -> bytes: ...
    async def write(self, key: str, content: bytes) -> None: ...

    async def delete(self, key: str) -> None:
        """Return only once storage confirms the file is gone. Deleting a missing file succeeds."""


class S3Storage:
    def __init__(self, config: StorageConfig) -> None:
        self._bucket = config.bucket
        self._client = boto3.client(
            "s3",
            endpoint_url=config.endpoint,
            region_name="auto",
            aws_access_key_id=config.access_key_id,
            aws_secret_access_key=config.secret_access_key,
            config=BotoConfig(
                connect_timeout=10,
                read_timeout=60,
                retries={"mode": "standard", "max_attempts": 3},
                s3={"addressing_style": "path"},
                # boto3's newer default checksums are an AWS extension that R2 may not support.
                request_checksum_calculation="when_required",
                response_checksum_validation="when_required",
            ),
        )

    async def read(self, key: str) -> bytes:
        def run() -> bytes:
            return self._client.get_object(Bucket=self._bucket, Key=key)["Body"].read()

        return await asyncio.to_thread(run)

    async def write(self, key: str, content: bytes) -> None:
        await asyncio.to_thread(self._client.put_object, Bucket=self._bucket, Key=key, Body=content)

    async def delete(self, key: str) -> None:
        await asyncio.to_thread(self._client.delete_object, Bucket=self._bucket, Key=key)

    async def check(self) -> None:
        """Raise unless the bucket answers with these credentials."""
        try:
            await self.read("connection-check")
        except ClientError as error:
            if error.response["Error"]["Code"] != "NoSuchKey":
                raise
