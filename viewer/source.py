"""One file inside the export, read in pieces. Its size does not matter: it is never in memory as a whole."""
from __future__ import annotations

import codecs
import zlib
from typing import Callable, Iterator

BLOCK = 1 << 20  # bytes taken from the zip at a time
CHUNK = 4 << 20  # bytes unpacked at a time


class Unreadable(Exception):
    """The zip itself is out of reach. The message is shown to the user."""


class Source:
    """read(start, length) returns that part of the file as it is stored in the zip, usually compressed."""

    def __init__(self, read: Callable[[int, int], bytes], stored: int, method: int = 0) -> None:
        self.stored, self.method = stored, method
        self.size = 0  # unpacked size, as far as the file has been read
        self._read = read
        if stored <= BLOCK:  # small files stay in memory; larger ones are read from the zip again when needed
            kept = self._part(0)
            self._read = lambda start, length: kept[start:start + length]

    @classmethod
    def of(cls, data: bytes) -> Source:
        return cls(lambda start, length: data[start:start + length], len(data))

    def _part(self, start: int) -> bytes:
        length = min(BLOCK, self.stored - start)
        try:
            data = self._read(start, length)
        except Exception as exc:  # whatever the browser reports
            raise Unreadable("The zip file can no longer be read. If it was moved, renamed or changed, open it again.") from exc
        if len(data) != length:
            raise Unreadable("The zip file is incomplete. Try downloading the export again.")
        return data

    def _unpacked(self) -> Iterator[bytes]:
        if self.method not in (0, 8):
            raise ValueError("This file uses a zip compression method that is not supported.")
        unpack = zlib.decompressobj(-15)
        for start in range(0, self.stored, BLOCK):
            data = self._part(start)
            if self.method == 0:
                yield data
                continue
            while data and not unpack.eof:
                yield unpack.decompress(data, CHUNK)
                data = unpack.unconsumed_tail
        while self.method == 8 and not unpack.eof:
            data = unpack.decompress(b"", CHUNK)
            if not data:
                raise ValueError("The file ends too early.")
            yield data

    def text(self) -> Iterator[str]:
        decode = codecs.getincrementaldecoder("utf-8")("replace").decode
        size = 0
        for data in self._unpacked():
            size += len(data)
            self.size = max(self.size, size)
            yield decode(data)
        yield decode(b"", True)
