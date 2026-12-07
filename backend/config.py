"""
Configuration loader for radar-monitoring-platform.
Loads all settings from config/config.yaml using PyYAML.
"""

from __future__ import annotations

import logging
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Dict

import yaml

_CONFIG_PATH = Path(__file__).parent.parent / "config" / "config.yaml"
logger = logging.getLogger("config")


@dataclass
class DatabaseConfig:
    host: str
    port: int
    name: str
    user: str
    password: str
    pool_size: int


@dataclass
class SystemConfig:
    query_timeout_seconds: int
    reconnect_interval_seconds: int
    max_reconnect_attempts: int


@dataclass
class RadarNoticeConfig:
    url: str
    cache_seconds: int
    timeout_seconds: int


@dataclass
class AppConfig:
    databases: Dict[str, DatabaseConfig]
    system: SystemConfig
    radar_notice: RadarNoticeConfig


def _require(mapping: dict, key: str, context: str) -> object:
    if key not in mapping:
        raise KeyError(f"Missing required config field '{key}' in {context}")
    return mapping[key]


def _parse_database(data: dict, name: str) -> DatabaseConfig:
    ctx = f"databases.{name}"
    return DatabaseConfig(
        host=str(_require(data, "host", ctx)),
        port=int(_require(data, "port", ctx)),
        name=str(_require(data, "name", ctx)),
        user=str(_require(data, "user", ctx)),
        password=str(_require(data, "password", ctx)),
        pool_size=int(_require(data, "pool_size", ctx)),
    )


def _parse_system(data: dict) -> SystemConfig:
    return SystemConfig(
        query_timeout_seconds=int(_require(data, "query_timeout_seconds", "system")),
        reconnect_interval_seconds=int(_require(data, "reconnect_interval_seconds", "system")),
        max_reconnect_attempts=int(_require(data, "max_reconnect_attempts", "system")),
    )


def _parse_radar_notice(data: dict | None) -> RadarNoticeConfig:
    data = data or {}
    return RadarNoticeConfig(
        url=str(data.get("url", "https://www.cwa.gov.tw/Data/js/Data_News.js")),
        cache_seconds=int(data.get("cache_seconds", 600)),
        timeout_seconds=int(data.get("timeout_seconds", 5)),
    )


def _load_config(path: Path = _CONFIG_PATH) -> AppConfig:
    if not path.exists():
        raise FileNotFoundError(f"Config file not found: {path}")
    with path.open("r", encoding="utf-8") as f:
        raw = yaml.safe_load(f)
    if not isinstance(raw, dict):
        raise ValueError("config.yaml must be a YAML mapping at the top level")

    db_raw = _require(raw, "databases", "root")
    databases: Dict[str, DatabaseConfig] = {}
    for db_name in ("file_status", "system_status", "disk_status"):
        if db_name not in db_raw:
            raise KeyError(f"Missing required database config: databases.{db_name}")
        databases[db_name] = _parse_database(db_raw[db_name], db_name)

    system = _parse_system(_require(raw, "system", "root"))
    radar_notice = _parse_radar_notice(raw.get("radar_notice"))
    return AppConfig(databases=databases, system=system, radar_notice=radar_notice)


_config: AppConfig | None = None


# ---------------------------------------------------------------------------
# Alert rules (config/alert_rules.yaml)
# ---------------------------------------------------------------------------

_ALERT_RULES_PATH = Path(__file__).parent.parent / "config" / "alert_rules.yaml"
_alert_rules_lock = threading.Lock()
_alert_rules: dict | None = None
_alert_rules_mtime: float = 0.0

# (section, key) of three-level rules and whether values must ascend.
_THREE_LEVEL_RULES = [
    (("instrument", "offsets_minutes"), True),
    (("computer", "memory_used_pct"), True),
    (("computer", "disk_free_pct"), False),
    (("computer", "cpu_update_timeout_min"), True),
    (("ranking", "cpu_load1_bar_pct"), True),
]
_SCALAR_RULES = [
    ("instrument", "default_interval_minutes"),
    ("instrument", "disconnect_minutes"),
    ("homepage", "cpu_load15_red"),
    ("homepage", "cpu_update_timeout_min_red"),
]


def _validate_alert_rules(raw: object) -> dict:
    """Validate and normalize alert_rules.yaml content. Raises on any problem."""
    if not isinstance(raw, dict):
        raise ValueError("alert_rules.yaml must be a YAML mapping at the top level")
    rules: dict = {}

    def _number(value: object, ctx: str) -> float:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"alert_rules.{ctx} must be a number, got {value!r}")
        return float(value)

    for section, key in _SCALAR_RULES:
        sec = _require(raw, section, "alert_rules")
        if not isinstance(sec, dict):
            raise ValueError(f"alert_rules.{section} must be a mapping")
        value = _number(_require(sec, key, f"alert_rules.{section}"), f"{section}.{key}")
        if value <= 0:
            raise ValueError(f"alert_rules.{section}.{key} must be > 0")
        rules.setdefault(section, {})[key] = value

    for (section, key), ascending in _THREE_LEVEL_RULES:
        sec = _require(raw, section, "alert_rules")
        if not isinstance(sec, dict):
            raise ValueError(f"alert_rules.{section} must be a mapping")
        levels = _require(sec, key, f"alert_rules.{section}")
        if not isinstance(levels, dict):
            raise ValueError(f"alert_rules.{section}.{key} must be a mapping")
        ctx = f"{section}.{key}"
        y = _number(_require(levels, "yellow", f"alert_rules.{ctx}"), f"{ctx}.yellow")
        o = _number(_require(levels, "orange", f"alert_rules.{ctx}"), f"{ctx}.orange")
        r = _number(_require(levels, "red", f"alert_rules.{ctx}"), f"{ctx}.red")
        ordered = (y < o < r) if ascending else (y > o > r)
        if not ordered:
            order = "yellow < orange < red" if ascending else "yellow > orange > red"
            raise ValueError(f"alert_rules.{ctx} must satisfy {order}")
        rules.setdefault(section, {})[key] = {"yellow": y, "orange": o, "red": r}

    # Per-instrument thresholds (absolute minutes): file_type -> yellow/orange/red.
    overrides_raw = raw["instrument"].get("overrides") or {}
    if not isinstance(overrides_raw, dict):
        raise ValueError("alert_rules.instrument.overrides must be a mapping")
    overrides: dict = {}
    for file_type, levels in overrides_raw.items():
        ctx = f"instrument.overrides.{file_type}"
        if not isinstance(levels, dict):
            raise ValueError(f"alert_rules.{ctx} must be a mapping")
        y = _number(_require(levels, "yellow", f"alert_rules.{ctx}"), f"{ctx}.yellow")
        o = _number(_require(levels, "orange", f"alert_rules.{ctx}"), f"{ctx}.orange")
        r = _number(_require(levels, "red", f"alert_rules.{ctx}"), f"{ctx}.red")
        if not (0 < y < o < r):
            raise ValueError(f"alert_rules.{ctx} must satisfy 0 < yellow < orange < red")
        overrides[str(file_type)] = {"yellow": y, "orange": o, "red": r}
    rules["instrument"]["overrides"] = overrides

    return rules


def get_alert_rules() -> dict:
    """Return validated alert rules, reloading when the file's mtime changes.

    If a reload fails (bad YAML / invalid values), the last valid rules are kept
    and the error is logged. Raises only if no valid rules were ever loaded.
    """
    global _alert_rules, _alert_rules_mtime
    with _alert_rules_lock:
        try:
            mtime = _ALERT_RULES_PATH.stat().st_mtime
        except OSError as exc:
            if _alert_rules is not None:
                logger.error("alert_rules.yaml unavailable, using last valid rules: %s", exc)
                return _alert_rules
            raise FileNotFoundError(f"Alert rules file not found: {_ALERT_RULES_PATH}") from exc

        if _alert_rules is None or mtime != _alert_rules_mtime:
            try:
                with _ALERT_RULES_PATH.open("r", encoding="utf-8") as f:
                    loaded = _validate_alert_rules(yaml.safe_load(f))
            except Exception as exc:
                if _alert_rules is None:
                    raise
                logger.error("Invalid alert_rules.yaml, using last valid rules: %s", exc)
                _alert_rules_mtime = mtime  # do not re-log on every call
                return _alert_rules
            _alert_rules = loaded
            _alert_rules_mtime = mtime
            logger.info("Alert rules loaded from %s", _ALERT_RULES_PATH)
        return _alert_rules


def get_config() -> AppConfig:
    global _config
    if _config is None:
        _config = _load_config()
    return _config
