"""Shared HTTP plumbing: one pooled client, bounded retries, error mapping and per-request call accounting."""

from __future__ import annotations

import contextvars
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from threading import Lock
from typing import Any

import httpx
from django.conf import settings

from providers.base import ProviderError, ProviderErrorKind

_client: httpx.Client | None = None
_client_lock = Lock()


def client() -> httpx.Client:
    global _client
    with _client_lock:
        if _client is None:
            _client = httpx.Client(
                timeout=httpx.Timeout(connect=5.0, read=25.0, write=10.0, pool=5.0),
                headers={"User-Agent": settings.HTTP_USER_AGENT},
                limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
            )
        return _client


@dataclass
class CallRecord:
    provider: str
    endpoint: str
    locations: int
    duration_ms: float
    ok: bool


@dataclass
class CallLog:
    """External calls made while serving one API request (exposed in the response `meta`)."""

    calls: list[CallRecord] = field(default_factory=list)
    cache_hits: dict[str, int] = field(default_factory=dict)
    cache_misses: dict[str, int] = field(default_factory=dict)
    _lock: Lock = field(default_factory=Lock)

    def record(self, rec: CallRecord) -> None:
        with self._lock:
            self.calls.append(rec)

    def hit(self, kind: str, n: int = 1) -> None:
        with self._lock:
            self.cache_hits[kind] = self.cache_hits.get(kind, 0) + n

    def miss(self, kind: str, n: int = 1) -> None:
        with self._lock:
            self.cache_misses[kind] = self.cache_misses.get(kind, 0) + n


_current_log: contextvars.ContextVar[CallLog | None] = contextvars.ContextVar(
    "call_log", default=None
)


@contextmanager
def call_log() -> Iterator[CallLog]:
    log = CallLog()
    token = _current_log.set(log)
    try:
        yield log
    finally:
        _current_log.reset(token)


def current_log() -> CallLog | None:
    return _current_log.get()


def request_json(
    provider: str,
    method: str,
    url: str,
    *,
    params: dict[str, Any] | None = None,
    json: Any = None,
    locations: int = 1,
    retries: int = 1,
    log: CallLog | None = None,
) -> Any:
    """Perform a request with one retry on 429/5xx/timeout and map failures to ProviderError.

    Pass `log` explicitly when calling from a worker thread (context variables do not follow
    ThreadPoolExecutor tasks).
    """
    log = log or current_log()
    endpoint = url.split("?")[0].rsplit("/", 1)[-1]
    attempt = 0
    while True:
        started = time.perf_counter()
        try:
            resp = client().request(method, url, params=params, json=json)
        except httpx.TimeoutException as exc:
            _record(log, provider, endpoint, locations, started, ok=False)
            if attempt < retries:
                attempt += 1
                continue
            raise ProviderError(provider, ProviderErrorKind.TIMEOUT, str(exc)) from exc
        except httpx.HTTPError as exc:
            _record(log, provider, endpoint, locations, started, ok=False)
            raise ProviderError(provider, ProviderErrorKind.UPSTREAM, str(exc)) from exc
        ok = resp.status_code < 400
        _record(log, provider, endpoint, locations, started, ok=ok)
        if resp.status_code == 429 or resp.status_code >= 500:
            if attempt < retries:
                attempt += 1
                time.sleep(0.6 * attempt)
                continue
            kind = (
                ProviderErrorKind.RATE_LIMITED
                if resp.status_code == 429
                else ProviderErrorKind.UPSTREAM
            )
            raise ProviderError(provider, kind, f"HTTP {resp.status_code}")
        if not ok:
            raise ProviderError(
                provider,
                ProviderErrorKind.BAD_RESPONSE,
                f"HTTP {resp.status_code}: {resp.text[:300]}",
            )
        try:
            return resp.json()
        except ValueError as exc:
            raise ProviderError(provider, ProviderErrorKind.BAD_RESPONSE, "invalid JSON") from exc


def _record(
    log: CallLog | None, provider: str, endpoint: str, locations: int, started: float, *, ok: bool
) -> None:
    if log is not None:
        log.record(
            CallRecord(provider, endpoint, locations, (time.perf_counter() - started) * 1000, ok)
        )
