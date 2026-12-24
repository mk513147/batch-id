import struct
import tracemalloc
import zipfile

import pytest

from batchid_worker import archive
from batchid_worker.archive import ArchiveRejected, FileRejected, PhotoArchive, display_name
from zips import JPEG, jpeg, make_zip, patch_headers

MB = 1_000_000


def open_archive(content: bytes, max_file: int = MB, max_total: int = 10 * MB) -> PhotoArchive:
    return PhotoArchive(content, max_file, max_total)


def rejection(content: bytes, **limits: int) -> str:
    with pytest.raises(ArchiveRejected) as error:
        open_archive(content, **limits)
    return error.value.reason


def test_finds_photos_by_content_and_reports_the_rest() -> None:
    photo = jpeg()
    files = {
        "a.jpg": photo,
        "misnamed.txt": b"\x89PNG\r\n\x1a\n....",
        "c.webp": b"RIFF\x04\x00\x00\x00WEBP",
        "virus.jpg": b"MZ program",
        "nested.zip": make_zip({"inner.jpg": jpeg()}),
        "empty.jpg": b"",
        "folder/": b"",
        "__MACOSX/._a.jpg": JPEG,
        ".DS_Store": b"x",
        "sub/Thumbs.db": b"x",
    }
    opened = open_archive(make_zip(files))
    candidates, rejected = opened.inspect()
    assert [(c.name, c.format) for c in candidates] == [("a.jpg", "jpeg"), ("misnamed.txt", "png"), ("c.webp", "webp")]
    assert {r["name"] for r in rejected} == {"virus.jpg", "nested.zip", "empty.jpg"}
    assert {r["reason"] for r in rejected} == {"unsupported_type"}
    assert opened.read(candidates[0]) == photo


@pytest.mark.parametrize(
    ("path", "name"),
    [
        ("../../../etc/passwd.jpg", "passwd.jpg"),
        ("C:\\Windows\\evil.jpg", "evil.jpg"),
        ("/absolute.jpg", "absolute.jpg"),
        ("a\x00b\u202egpj.exe", "abgpj.exe"),
        ("..", ".."),
        ("x" * 400, "x" * 255),
        ("\n", "Unnamed file"),
    ],
)
def test_paths_are_reduced_to_a_display_name(path: str, name: str) -> None:
    assert display_name(path) == name


@pytest.mark.parametrize("content", [b"", b"PK\x03\x04", b"PK\x03\x04" + b"\0" * 500, make_zip({"a.jpg": jpeg()})[:-30]])
def test_rejects_malformed_archives(content: bytes) -> None:
    assert rejection(content) == "invalid_archive"


def test_rejects_a_zip_bomb_without_unpacking_it() -> None:
    bomb = make_zip({f"{i}.jpg": JPEG + b"\0" * (20 * MB) for i in range(5)})
    assert len(bomb) < MB
    tracemalloc.start()
    assert rejection(bomb, max_file=25 * MB, max_total=50 * MB) == "archive_too_large"
    assert tracemalloc.get_traced_memory()[1] < 5 * MB
    tracemalloc.stop()


def test_a_false_declared_size_cannot_hide_a_bomb() -> None:
    # Uncompressed size: offset 22 in the local header, 24 in the file list.
    lying = patch_headers(make_zip({"a.jpg": JPEG + b"\0" * (20 * MB)}), 22, 24, struct.pack("<I", 1000))
    tracemalloc.start()
    assert open_archive(lying).inspect() == ([], [{"name": "a.jpg", "reason": "damaged"}])
    assert tracemalloc.get_traced_memory()[1] < 5 * MB
    tracemalloc.stop()


def test_rejects_entries_that_share_the_same_data() -> None:
    # The "better zip bomb": many entries in the file list point at one compressed file.
    content = make_zip({"a.jpg": JPEG + b"\0" * MB})
    start, end = content.index(b"PK\x01\x02"), content.index(b"PK\x05\x06")
    entry = content[start:end]
    copies = 100
    tail = bytearray(content[end:])
    struct.pack_into("<HHII", tail, 8, copies, copies, len(entry) * copies, start)
    assert rejection(content[:start] + entry * copies + bytes(tail), max_file=2 * MB) in ("archive_too_large", "invalid_archive")


def test_limits_the_number_of_files(monkeypatch: pytest.MonkeyPatch) -> None:
    content = make_zip({f"{i}.jpg": b"" for i in range(20)})
    monkeypatch.setattr(archive, "MAX_ENTRIES", 19)
    assert rejection(content) == "archive_too_many_files"


def test_refuses_a_huge_file_list_before_parsing_it() -> None:
    content = make_zip({("x" * 60_000) + str(i): b"" for i in range(20)})
    assert rejection(content) == "archive_too_many_files"


def test_rejects_unreadable_and_oversized_photos_individually() -> None:
    encrypted = patch_headers(make_zip({"secret.jpg": jpeg()}), 6, 8, b"\x01\x00")
    assert open_archive(encrypted).inspect() == ([], [{"name": "secret.jpg", "reason": "encrypted"}])

    exotic = make_zip({"a.jpg": jpeg()}, zipfile.ZIP_LZMA)
    assert open_archive(exotic).inspect()[1][0]["reason"] == "damaged"

    big = open_archive(make_zip({"big.jpg": jpeg(2000)}), max_file=1999).inspect()
    assert big == ([], [{"name": "big.jpg", "reason": "file_too_large"}])

    photo = jpeg(5000)
    damaged = make_zip({"a.jpg": photo}, zipfile.ZIP_STORED).replace(photo[-50:], b"\0" * 50)
    opened = open_archive(damaged)
    with pytest.raises(FileRejected, match="damaged"):
        opened.read(opened.inspect()[0][0])
