"""radar_notice_archive 測試（不連外）。"""
import json
from datetime import datetime, timezone

from backend.services.radar_notice_archive import archive_notices

A = {"station": "樹林", "message": "A"}
B = {"station": "七股", "message": "B"}


def test_append_and_dedup_across_days(tmp_path):
    d = tmp_path / "docs"
    day1 = datetime(2026, 11, 30, 10, 0, tzinfo=timezone.utc)
    day2 = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)

    assert len(archive_notices([A, A], d, now=day1)) == 1  # 同批重複只存一次
    assert [r["message"] for r in archive_notices([A, B], d, now=day2)] == ["B"]
    assert archive_notices([A, B], d, now=day2) == []

    f1 = d / "2026-11-30.jsonl"
    f2 = d / "2026-12-01.jsonl"
    assert json.loads(f1.read_text(encoding="utf-8"))["message"] == "A"
    assert json.loads(f2.read_text(encoding="utf-8"))["message"] == "B"


def test_empty_creates_nothing(tmp_path):
    d = tmp_path / "docs"
    assert archive_notices([], d) == []
    assert not d.exists()
