"""Builds ZIP files for tests, including hostile ones."""

import io
import os
import zipfile

JPEG = b"\xff\xd8\xff\xe0"


def jpeg(size: int = 100) -> bytes:
    """Bytes that start like a JPEG and are otherwise unique."""
    return JPEG + os.urandom(size - len(JPEG))


def make_zip(files: dict[str, bytes], compression: int = zipfile.ZIP_DEFLATED) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression) as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return buffer.getvalue()


def patch_headers(content: bytes, local_offset: int, central_offset: int, value: bytes) -> bytes:
    """Overwrite one field in the first file's local header and its entry in the file list."""
    data = bytearray(content)
    central = data.index(b"PK\x01\x02")
    data[local_offset : local_offset + len(value)] = value
    data[central + central_offset : central + central_offset + len(value)] = value
    return bytes(data)
