"""radar_notice_service 解析測試（不連外）。"""
from backend.services.radar_notice_service import parse_radar_notices

SAMPLE = """var Radar_News={
  'C':{
    'title_str':"本署樹林雷達站因年度保養，自2026年11月17日08時30分至2026年11月19日17時00分不定時停止觀測。<br />本署七股雷達站因維護保養，自2026年11月18日09時00分至2026年11月18日12時00分不定時停止觀測。<br />",
    'title_html':"x"
  },
  'E':{'title_str':"The Shulin ..."},
};
"""


def test_parse_two_notices():
    n = parse_radar_notices(SAMPLE)
    assert [x["station"] for x in n] == ["樹林", "七股"]
    assert "年度保養" in n[0]["message"] and "<br" not in n[0]["message"]


def test_parse_empty_and_garbage():
    assert parse_radar_notices("") == []
    assert parse_radar_notices("var Radar_News={'C':{'title_str':\"\"}};") == []


def test_archive_appends_and_dedups(tmp_path, monkeypatch):
    import json
    from datetime import datetime
    from types import SimpleNamespace
    from backend.services import radar_notice_service as svc

    d = tmp_path / "docs"
    cfg = SimpleNamespace(radar_notice=SimpleNamespace(archive_dir=str(d)))
    monkeypatch.setattr(svc, "get_config", lambda: cfg)
    monkeypatch.setattr(svc, "_archived", None)

    a = {"station": "樹林", "message": "A"}
    b = {"station": "七股", "message": "B"}
    assert svc.archive_notices([a]) == 1
    assert svc.archive_notices([a, b]) == 1  # A 已存過
    f = d / f"{datetime.now().astimezone():%Y-%m-%d}.jsonl"
    recs = [json.loads(l) for l in f.read_text(encoding="utf-8").splitlines()]
    assert [r["message"] for r in recs] == ["A", "B"]
    assert "first_seen" in recs[0]

    monkeypatch.setattr(svc, "_archived", None)  # 模擬重啟：由檔案重建去重集合
    assert svc.archive_notices([a, b]) == 0


def test_archive_disabled_when_dir_empty(monkeypatch):
    from types import SimpleNamespace
    from backend.services import radar_notice_service as svc

    cfg = SimpleNamespace(radar_notice=SimpleNamespace(archive_dir=""))
    monkeypatch.setattr(svc, "get_config", lambda: cfg)
    assert svc.archive_notices([{"station": "x", "message": "y"}]) == 0
