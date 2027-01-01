import pytest

from app.engine.queue_engine import reset_rate_limiters, set_rate_limiter_clock
from app.services.staff_auth import invalidate_principal_cache, set_cache_clock


@pytest.fixture(autouse=True)
def reset_in_process_state():
    invalidate_principal_cache()
    set_cache_clock(None)
    reset_rate_limiters()
    set_rate_limiter_clock(None)
    yield
    invalidate_principal_cache()
    set_cache_clock(None)
    reset_rate_limiters()
    set_rate_limiter_clock(None)
