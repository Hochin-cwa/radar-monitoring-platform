"""
Radar notice archive — 將氣象署雷達站公告另存為檔案（由 scripts/fetch_radar_notices.py 呼叫）。

新公告追加到 <dir>/YYYY-MM-DD.jsonl（日期為首次看到的日期），
每行 JSON：first_seen、station、message。依 message 在所有日期檔間去重。
"""
from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Set

_DATE_FILE_GLOB = "[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].jsonl"


def _load_archived(directory: Path) -> Set[str]:
    seen: Set[str] = set()
    for f in directory.glob(_DATE_FILE_GLOB):
        with f.open("r", encoding="utf-8") as fh:
            for line in fh:
                try:
                    seen.add(json.loads(line)["message"])
                except (ValueError, KeyError, TypeError):
                    continue
    return seen


def archive_notices(
    notices: List[Dict[str, str]],
    directory: Path,
    now: Optional[datetime] = None,
) -> List[Dict[str, str]]:
    """存入尚未存過的公告，回傳實際新增的紀錄。"""
    seen = _load_archived(directory)
    new: List[Dict[str, str]] = []
    for n in notices:
        if n["message"] in seen:
            continue
        seen.add(n["message"])  # 同一批內重複的也只存一次
        new.append(n)
    if not new:
        return []
    now = now or datetime.now().astimezone()
    directory.mkdir(parents=True, exist_ok=True)
    records = [
        {"first_seen": now.isoformat(timespec="seconds"),
         "station": n["station"], "message": n["message"]}
        for n in new
    ]
    with (directory / f"{now:%Y-%m-%d}.jsonl").open("a", encoding="utf-8") as f:
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    return records
