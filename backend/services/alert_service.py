"""
Alert service for radar-monitoring-platform.
Queries all FileCheck tables for each instrument's latest snapshot,
calculates diff_time_minutes, and compares against per-instrument thresholds.
All thresholds come from config/alert_rules.yaml: per-instrument overrides
(instrument.overrides), otherwise T-based defaults (yellow = T+a, orange = T+b,
red = T+c) using the default T and offsets in the same file.
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timezone
from typing import Tuple

from sqlalchemy import text
from sqlalchemy.exc import OperationalError, SQLAlchemyError

from backend.config import get_alert_rules
from backend.database import get_session
from backend.models import InstrumentStatus
from backend.services.log_safe import sanitize_log

logger = logging.getLogger("alert_service")

_INSTRUMENT_STATUS_SQL = text("""
SELECT
    ftl.FileType,
    ftl.EquipmentName,
    fc.IP,
    fc.FileTime,
    TIMESTAMPDIFF(SECOND, FROM_UNIXTIME(fc.FileTime), NOW()) / 60.0 AS diff_time_minutes
FROM FileTypeList ftl
LEFT JOIN (
    SELECT IP, FileType, FileTime FROM radarFileCheck
    UNION ALL
    SELECT IP, FileType, FileTime FROM HFradarFileCheck
    UNION ALL
    SELECT IP, FileType, FileTime FROM satelliteFileCheck
    UNION ALL
    SELECT IP, FileType, FileTime FROM windprofilerFileCheck
    UNION ALL
    SELECT IP, FileType, FileTime FROM DSFileCheck
) fc ON ftl.FileType = fc.FileType
""")

_SYSTEM_IP_DEPT_SQL = text("SELECT IP, Department FROM SystemIPList")

# ── 儀器狀態快取 ─────────────────────────────────────────────
_STATUS_CACHE_TTL = 60  # 秒
_status_cache: list[InstrumentStatus] | None = None
_status_cache_time: float = 0.0
_status_cache_lock = threading.Lock()


def _default_interval() -> float:
    """Default data interval T (minutes) from config/alert_rules.yaml."""
    return get_alert_rules()["instrument"]["default_interval_minutes"]


def calculate_thresholds(interval_minutes: float) -> Tuple[float, float, float]:
    """Auto-calculate three alert thresholds from interval T.

    Returns (yellow, orange, red) = (T+offset_yellow, T+offset_orange, T+offset_red),
    with offsets taken from config/alert_rules.yaml (default 5 / 10 / 20).
    """
    offsets = get_alert_rules()["instrument"]["offsets_minutes"]
    return (
        interval_minutes + offsets["yellow"],
        interval_minutes + offsets["orange"],
        interval_minutes + offsets["red"],
    )


def _get_override(file_type: str) -> Tuple[float, float, float] | None:
    """Return the per-instrument (yellow, orange, red) from alert_rules.yaml, if any."""
    ov = get_alert_rules()["instrument"]["overrides"].get(file_type)
    if ov is None:
        return None
    return (ov["yellow"], ov["orange"], ov["red"])


def _get_interval(file_type: str) -> float:
    """Return interval_minutes for a file_type (override's yellow, else default T)."""
    ov = _get_override(file_type)
    return ov[0] if ov is not None else _default_interval()


def _get_thresholds(file_type: str) -> Tuple[float, float, float]:
    """Return (yellow, orange, red) for a file_type.

    Uses the per-instrument override in config/alert_rules.yaml if present,
    otherwise T-based defaults.
    """
    ov = _get_override(file_type)
    return ov if ov is not None else calculate_thresholds(_default_interval())


def _load_ip_department_map() -> dict[str, str]:
    try:
        with get_session("system_status") as session:
            rows = session.execute(_SYSTEM_IP_DEPT_SQL).fetchall()
        return {row.IP: (row.Department or "") for row in rows}
    except Exception as exc:
        logger.warning("Failed to load IP->Department map: %s", exc)
        return {}


def get_all_instrument_statuses() -> list[InstrumentStatus]:
    global _status_cache, _status_cache_time
    now = time.time()

    with _status_cache_lock:
        if _status_cache is not None and now - _status_cache_time < _STATUS_CACHE_TTL:
            return _status_cache

    from backend.config import get_config
    timeout = get_config().system.query_timeout_seconds
    ip_dept = _load_ip_department_map()

    try:
        with get_session("file_status") as session:
            rows = session.execute(
                _INSTRUMENT_STATUS_SQL.execution_options(timeout=timeout)
            ).fetchall()
    except (OperationalError, SQLAlchemyError) as exc:
        logger.error("get_all_instrument_statuses: DB error: %s", sanitize_log(exc))
        with _status_cache_lock:
            return _status_cache or []

    statuses: list[InstrumentStatus] = []
    for row in rows:
        file_type: str = row.FileType
        interval = _get_interval(file_type)
        t_yellow, t_orange, t_red = _get_thresholds(file_type)
        department = ip_dept.get(row.IP or "", "") or None

        # 找不到對應科別的儀器不顯示
        if not department:
            continue

        if row.FileTime is None or row.diff_time_minutes is None:
            statuses.append(InstrumentStatus(
                file_type=file_type,
                equipment_name=row.EquipmentName or "",
                ip=row.IP or None,
                department=department,
                latest_file_time=None,
                diff_time_minutes=None,
                interval_minutes=interval,
                threshold_yellow=t_yellow,
                threshold_orange=t_orange,
                threshold_red=t_red,
                is_alert=True,
            ))
            continue

        diff = max(0.0, float(row.diff_time_minutes))
        latest_file_time = datetime.fromtimestamp(float(row.FileTime), tz=timezone.utc)

        statuses.append(InstrumentStatus(
            file_type=file_type,
            equipment_name=row.EquipmentName or "",
            ip=row.IP or None,
            department=department,
            latest_file_time=latest_file_time,
            diff_time_minutes=diff,
            interval_minutes=interval,
            threshold_yellow=t_yellow,
            threshold_orange=t_orange,
            threshold_red=t_red,
            is_alert=diff > t_yellow,
        ))

    logger.info("get_all_instrument_statuses: %d instruments queried", len(statuses))
    with _status_cache_lock:
        _status_cache = statuses
        _status_cache_time = time.time()
    return statuses


def get_instrument_thresholds(file_type: str) -> Tuple[float, float, float]:
    """Return (yellow, orange, red) thresholds for a file_type."""
    return _get_thresholds(file_type)
