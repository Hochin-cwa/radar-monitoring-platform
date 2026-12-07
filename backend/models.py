"""
Pydantic data models for radar-monitoring-platform.
"""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel


class InstrumentStatus(BaseModel):
    file_type: str
    equipment_name: str
    ip: Optional[str] = None
    department: Optional[str] = None
    latest_file_time: Optional[datetime] = None
    diff_time_minutes: Optional[float] = None
    interval_minutes: float          # 資料週期 T
    threshold_yellow: float          # 來自 alert_rules.yaml（個別設定或 T + 偏移量）
    threshold_orange: float
    threshold_red: float
    is_alert: bool


class CurrentStatusResponse(BaseModel):
    instruments: list[InstrumentStatus]
    calculated_at: datetime
    status: str


# --- computer-status-unified-card models ---

class DiskEntry(BaseModel):
    file_system: str
    used_pct: Optional[float]


class ComputerItem(BaseModel):
    ip: str
    equipment_name: Optional[str] = None
    department: Optional[str] = None
    load_1: Optional[float] = None
    load_5: Optional[float] = None
    load_15: Optional[float] = None
    memory_use: Optional[float] = None
    server_time: Optional[str] = None
    disks: list[DiskEntry] = []


class ComputerStatusResponse(BaseModel):
    items: list[ComputerItem]
    disk_error: bool
