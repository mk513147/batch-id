"""Reads photos from untrusted ZIP files.

Nothing is written to disk and names in the archive are used only for display, so paths such as
"../../x" have no effect. Archives inside archives are never opened.
"""

import io
import unicodedata
import zipfile
import zlib
from dataclasses import dataclass, field

# A plan allows far fewer photos. This also leaves room for other files in the archive.
MAX_ENTRIES = 2_000
# Bounds the memory used to parse the archive's file list, before any entry is checked.
MAX_DIRECTORY_BYTES = 1_000_000
SIGNATURE_BYTES = 12
MAX_NAME_LENGTH = 255
MAX_REPORTED_FILES = 200
_CHUNK = 256 * 1024
_ENCRYPTED = 0x1
_COMPRESSION = (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
# Files that operating systems add without the user knowing.
_SYSTEM_FILES = {"thumbs.db", "desktop.ini"}
_DAMAGED = (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError, ValueError)


class ArchiveRejected(Exception):
    """The whole archive is refused. `reason` is one of the values allowed in app.uploads.rejection."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class FileRejected(Exception):
    """One file in the archive is refused."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class Candidate:
    name: str
    format: str
    entry: zipfile.ZipInfo = field(repr=False)


class _BoundedReads(io.BytesIO):
    """zipfile reads the whole file list with one call, sized by the archive itself."""

    def read(self, size: int | None = -1, /) -> bytes:
        remaining = max(0, self.getbuffer().nbytes - self.tell())
        wanted = remaining if size is None or size < 0 else min(size, remaining)
        if wanted > MAX_DIRECTORY_BYTES:
            raise ArchiveRejected("archive_too_many_files")
        return super().read(wanted)


def detect_format(start: bytes) -> str | None:
    """Identify a photo by its content, never by its name."""
    if start.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if start.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if start[:4] == b"RIFF" and start[8:12] == b"WEBP":
        return "webp"
    return None


def display_name(path: str) -> str:
    """Drop folders, control characters and invisible direction marks."""
    base = path.replace("\\", "/").rsplit("/", 1)[-1]
    clean = "".join(c for c in base if unicodedata.category(c) not in ("Cc", "Cf", "Cs")).strip()
    return clean[:MAX_NAME_LENGTH] or "Unnamed file"


def _is_system_file(path: str) -> bool:
    parts = path.replace("\\", "/").split("/")
    return "__MACOSX" in parts or parts[-1].startswith(".") or parts[-1].lower() in _SYSTEM_FILES


class PhotoArchive:
    def __init__(self, content: bytes, max_file_bytes: int, max_total_bytes: int) -> None:
        self._max_file_bytes = max_file_bytes
        try:
            self._zip = zipfile.ZipFile(_BoundedReads(content))
        except _DAMAGED as error:
            raise ArchiveRejected("invalid_archive") from error
        entries = self._zip.infolist()
        if len(entries) > MAX_ENTRIES:
            raise ArchiveRejected("archive_too_many_files")
        # zipfile never returns more than the declared size, so a false size cannot get past this.
        if sum(entry.file_size for entry in entries) > max_total_bytes:
            raise ArchiveRejected("archive_too_large")
        self._entries = [e for e in entries if not e.is_dir() and not _is_system_file(e.filename)]

    def inspect(self) -> tuple[list[Candidate], list[dict[str, str]]]:
        """Find the photos by reading only the start of each file."""
        candidates: list[Candidate] = []
        rejected: list[dict[str, str]] = []
        for entry in self._entries:
            name = display_name(entry.filename)
            try:
                image_format = detect_format(self._read(entry, SIGNATURE_BYTES))
                if image_format is None:
                    raise FileRejected("unsupported_type")
                if entry.file_size > self._max_file_bytes:
                    raise FileRejected("file_too_large")
                candidates.append(Candidate(name, image_format, entry))
            except FileRejected as error:
                rejected.append({"name": name, "reason": error.reason})
        return candidates, rejected

    def read(self, candidate: Candidate) -> bytes:
        """Extract one photo in memory, verifying its checksum."""
        return self._read(candidate.entry, None)

    def _read(self, entry: zipfile.ZipInfo, limit: int | None) -> bytes:
        if entry.flag_bits & _ENCRYPTED:
            raise FileRejected("encrypted")
        if entry.compress_type not in _COMPRESSION:
            raise FileRejected("damaged")
        try:
            with self._zip.open(entry) as file:
                if limit is not None:
                    return file.read(limit)
                parts = []
                while part := file.read(_CHUNK):
                    parts.append(part)
                content = b"".join(parts)
        except _DAMAGED as error:
            raise FileRejected("damaged") from error
        if len(content) != entry.file_size:
            raise FileRejected("damaged")
        return content
