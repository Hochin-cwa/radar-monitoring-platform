"""
Alert rules router — /api/v1/alert-rules

Exposes config/alert_rules.yaml so the frontend uses the same alert
conditions as the backend.
"""
from __future__ import annotations

import logging
from typing import Dict

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from backend.config import get_alert_rules

logger = logging.getLogger("routers.alert_rules")
router = APIRouter(prefix="/api/v1/alert-rules", tags=["alert-rules"])


class ThreeLevel(BaseModel):
    yellow: float
    orange: float
    red: float


class InstrumentRules(BaseModel):
    default_interval_minutes: float
    offsets_minutes: ThreeLevel
    disconnect_minutes: float
    overrides: Dict[str, ThreeLevel]


class ComputerRules(BaseModel):
    memory_used_pct: ThreeLevel
    disk_free_pct: ThreeLevel
    cpu_update_timeout_min: ThreeLevel


class HomepageRules(BaseModel):
    cpu_load15_red: float
    cpu_update_timeout_min_red: float


class RankingRules(BaseModel):
    cpu_load1_bar_pct: ThreeLevel


class AlertRulesResponse(BaseModel):
    instrument: InstrumentRules
    computer: ComputerRules
    homepage: HomepageRules
    ranking: RankingRules


@router.get("", response_model=AlertRulesResponse)
def get_rules() -> AlertRulesResponse:
    try:
        return AlertRulesResponse(**get_alert_rules())
    except Exception:
        logger.exception("Failed to load alert rules")
        raise HTTPException(status_code=503, detail="警示條件設定檔無法讀取")
