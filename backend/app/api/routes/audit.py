"""Audit endpoints: verify the hash chain and fetch single entries."""

from __future__ import annotations

from dataclasses import asdict

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import get_db
from app.api.presenters import audit_event_out
from app.db.models import AuditEntry
from app.gateway.audit import verify_chain
from app.schemas.audit import AuditEvent, VerifyOut

router = APIRouter(prefix="/audit", tags=["audit"])


@router.get("/verify", response_model=VerifyOut)
def verify(db: Session = Depends(get_db)) -> VerifyOut:
    """Recompute every hash; report the first tampered entry if any."""
    return VerifyOut(**asdict(verify_chain(db)))


@router.get("/entries/{entry_id}", response_model=AuditEvent)
def get_entry(entry_id: int, db: Session = Depends(get_db)) -> AuditEvent:
    entry = db.get(AuditEntry, entry_id)
    if entry is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=f"Audit entry {entry_id} not found")
    return audit_event_out(entry)
