import math
from typing import Iterable

from app.config import DEFAULT_SERVICE_SECONDS, ETA_WINDOW

MIN_SERVICE_SECONDS = 15.0
MAX_SERVICE_SECONDS = 45.0 * 60.0  # 45 minutes
MIN_WAIT_SAMPLES = 3
DEFAULT_FALLBACK_SECONDS = float(DEFAULT_SERVICE_SECONDS)


def is_valid_service_duration(duration_seconds: float) -> bool:
    """Return True if duration falls within [15s, 45m] outlier bounds."""
    return (
        isinstance(duration_seconds, (int, float))
        and math.isfinite(duration_seconds)
        and MIN_SERVICE_SECONDS <= float(duration_seconds) <= MAX_SERVICE_SECONDS
    )


def filter_valid_durations(
    durations: Iterable[float] | None,
    window: int = ETA_WINDOW,
) -> list[float]:
    """Filter out outlier durations (<15s or >45m) and keep the last `window` samples."""
    if not durations:
        return []
    valid = [float(d) for d in durations if is_valid_service_duration(d)]
    if window <= 0:
        return []
    return valid[-window:]


def compute_avg_service_seconds(
    durations: Iterable[float] | None,
    fallback_seconds: float = DEFAULT_FALLBACK_SECONDS,
    min_samples: int = MIN_WAIT_SAMPLES,
    window: int = ETA_WINDOW,
) -> int:
    """Compute rolling average service duration in seconds, falling back when <3 samples."""
    valid = filter_valid_durations(durations, window=window)
    if len(valid) < min_samples:
        return int(round(fallback_seconds))
    return int(round(sum(valid) / len(valid)))


def estimate_wait(
    ahead_count: int,
    durations: Iterable[float] | None,
    active_counters: int,
    fallback_seconds: float = DEFAULT_FALLBACK_SECONDS,
    min_samples: int = MIN_WAIT_SAMPLES,
    window: int = ETA_WINDOW,
) -> dict[str, int]:
    """Return estimated_wait_seconds, estimated_wait_minutes, and avg_service_seconds."""
    avg_service_seconds = compute_avg_service_seconds(
        durations=durations,
        fallback_seconds=fallback_seconds,
        min_samples=min_samples,
        window=window,
    )
    if ahead_count <= 0:
        return {
            "estimated_wait_seconds": 0,
            "estimated_wait_minutes": 0,
            "avg_service_seconds": avg_service_seconds,
        }

    counters = max(1, int(active_counters))
    estimated_wait_seconds = int(math.ceil((ahead_count * avg_service_seconds) / counters))
    estimated_wait_minutes = int(math.ceil(estimated_wait_seconds / 60.0))
    return {
        "estimated_wait_seconds": estimated_wait_seconds,
        "estimated_wait_minutes": estimated_wait_minutes,
        "avg_service_seconds": avg_service_seconds,
    }
