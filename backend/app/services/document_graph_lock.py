from __future__ import annotations

from contextlib import contextmanager
from threading import Lock, RLock
from typing import Iterator

_registry_lock = Lock()
_document_locks: dict[str, tuple[RLock, int]] = {}


@contextmanager
def document_graph_lock(document_id: str) -> Iterator[None]:
    with _registry_lock:
        lock, users = _document_locks.get(document_id, (RLock(), 0))
        _document_locks[document_id] = (lock, users + 1)

    lock.acquire()
    try:
        yield
    finally:
        lock.release()
        with _registry_lock:
            current_lock, users = _document_locks[document_id]
            if users == 1:
                del _document_locks[document_id]
            else:
                _document_locks[document_id] = (current_lock, users - 1)
