"""Unit tests for config/alert_rules.yaml loading, validation and API."""
from __future__ import annotations

import copy
import os

import pytest
import yaml
from fastapi.testclient import TestClient

import backend.config as cfg
from backend.services.alert_service import calculate_thresholds, _get_thresholds


@pytest.fixture
def real_rules() -> dict:
    with cfg._ALERT_RULES_PATH.open(encoding="utf-8") as f:
        return yaml.safe_load(f)


@pytest.fixture
def rules_file(tmp_path, monkeypatch, real_rules):
    """Point the loader at a temp copy and reset its cache."""
    path = tmp_path / "alert_rules.yaml"
    path.write_text(yaml.safe_dump(real_rules), encoding="utf-8")
    monkeypatch.setattr(cfg, "_ALERT_RULES_PATH", path)
    monkeypatch.setattr(cfg, "_alert_rules", None)
    monkeypatch.setattr(cfg, "_alert_rules_mtime", 0.0)
    return path


def _write(path, data: dict, mtime_bump: int = 10) -> None:
    path.write_text(yaml.safe_dump(data), encoding="utf-8")
    st = path.stat()
    os.utime(path, (st.st_atime, st.st_mtime + mtime_bump))


def test_shipped_file_is_valid_and_keeps_current_behavior():
    rules = cfg._validate_alert_rules(yaml.safe_load(cfg._ALERT_RULES_PATH.read_text(encoding="utf-8")))
    assert rules["instrument"]["default_interval_minutes"] == 7
    assert rules["instrument"]["offsets_minutes"] == {"yellow": 5, "orange": 10, "red": 20}
    assert rules["instrument"]["disconnect_minutes"] == 14400
    # 個別儀器閾值（由原 thresholds.yaml 遷入）
    assert len(rules["instrument"]["overrides"]) == 13
    assert rules["instrument"]["overrides"]["HFradar_bg00"] == {"yellow": 30, "orange": 40, "red": 50}
    assert rules["instrument"]["overrides"]["DS_skewt"] == {"yellow": 2000, "orange": 4000, "red": 6000}
    assert rules["instrument"]["overrides"]["RCCL_bufr_60"] == {"yellow": 60, "orange": 70, "red": 80}
    assert rules["computer"]["memory_used_pct"] == {"yellow": 60, "orange": 70, "red": 80}
    assert rules["computer"]["disk_free_pct"] == {"yellow": 10, "orange": 5, "red": 1}
    assert rules["computer"]["cpu_update_timeout_min"] == {"yellow": 3, "orange": 10, "red": 30}
    assert rules["homepage"] == {"cpu_load15_red": 10, "cpu_update_timeout_min_red": 10}
    assert rules["ranking"]["cpu_load1_bar_pct"] == {"yellow": 40, "orange": 60, "red": 80}


def test_calculate_thresholds_uses_offsets_from_file(rules_file, real_rules):
    assert calculate_thresholds(7.0) == (12.0, 17.0, 27.0)
    changed = copy.deepcopy(real_rules)
    changed["instrument"]["offsets_minutes"] = {"yellow": 1, "orange": 2, "red": 3}
    _write(rules_file, changed)
    assert calculate_thresholds(7.0) == (8.0, 9.0, 10.0)


def test_instrument_override_takes_priority_over_default(rules_file, real_rules):
    assert _get_thresholds("HFradar_bg00") == (30.0, 40.0, 50.0)
    assert _get_thresholds("SOME_OTHER_TYPE") == (12.0, 17.0, 27.0)
    changed = copy.deepcopy(real_rules)
    changed["instrument"]["overrides"]["NEW_TYPE"] = {"yellow": 1, "orange": 2, "red": 3}
    del changed["instrument"]["overrides"]["HFradar_bg00"]
    _write(rules_file, changed)
    assert _get_thresholds("NEW_TYPE") == (1.0, 2.0, 3.0)
    assert _get_thresholds("HFradar_bg00") == (12.0, 17.0, 27.0)


def test_no_overrides_section_is_allowed(rules_file, real_rules):
    changed = copy.deepcopy(real_rules)
    del changed["instrument"]["overrides"]
    _write(rules_file, changed)
    assert cfg.get_alert_rules()["instrument"]["overrides"] == {}


@pytest.mark.parametrize(
    "mutate",
    [
        lambda r: r["instrument"]["overrides"].update(BAD={"yellow": 5, "orange": 5, "red": 9}),
        lambda r: r["instrument"]["overrides"].update(BAD={"yellow": 5, "orange": 6}),
        lambda r: r["computer"]["memory_used_pct"].update(yellow=90),          # not ascending
        lambda r: r["computer"]["disk_free_pct"].update(yellow=1),             # not descending
        lambda r: r["computer"].pop("cpu_update_timeout_min"),                 # missing key
        lambda r: r["homepage"].update(cpu_load15_red="ten"),                  # not a number
        lambda r: r["instrument"].update(disconnect_minutes=0),                # must be > 0
    ],
)
def test_invalid_file_is_rejected_and_last_valid_rules_kept(rules_file, real_rules, mutate):
    first = cfg.get_alert_rules()
    bad = copy.deepcopy(real_rules)
    mutate(bad)
    _write(rules_file, bad)
    assert cfg.get_alert_rules() == first  # still the last valid set


def test_invalid_file_on_first_load_raises(rules_file, real_rules):
    bad = copy.deepcopy(real_rules)
    bad["computer"]["memory_used_pct"].update(yellow=90)
    _write(rules_file, bad, mtime_bump=0)
    with pytest.raises(ValueError):
        cfg.get_alert_rules()


def test_missing_file_on_first_load_raises(tmp_path, monkeypatch):
    monkeypatch.setattr(cfg, "_ALERT_RULES_PATH", tmp_path / "nope.yaml")
    monkeypatch.setattr(cfg, "_alert_rules", None)
    with pytest.raises(FileNotFoundError):
        cfg.get_alert_rules()


def test_api_returns_rules(rules_file, real_rules):
    from backend.main import app

    changed = copy.deepcopy(real_rules)
    changed["computer"]["memory_used_pct"] = {"yellow": 50, "orange": 65, "red": 75}
    _write(rules_file, changed)
    res = TestClient(app).get("/api/v1/alert-rules")
    assert res.status_code == 200
    body = res.json()
    assert body["computer"]["memory_used_pct"] == {"yellow": 50, "orange": 65, "red": 75}
    assert set(body) == {"instrument", "computer", "homepage", "ranking"}
