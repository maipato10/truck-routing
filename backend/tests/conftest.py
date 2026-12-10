from __future__ import annotations

from collections.abc import Iterator

import pytest
from django.core.cache import cache

from services.trip_planner import clear_prepared


@pytest.fixture(autouse=True)
def _clear_cache() -> Iterator[None]:
    cache.clear()
    clear_prepared()
    yield
    cache.clear()
    clear_prepared()
