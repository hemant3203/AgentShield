"""Approval queue endpoints (dashboard "Approvals" screen)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_db, get_gateway
from app.api.presenters import approval_out
from app.db.models import Approval
from app.gateway import approvals as service
from app.gateway.pipeline import Gateway
from app.schemas.approvals import ApprovalOut, ApproveRequest, DenyRequest
from app.schemas.common import ApprovalStatus

router = APIRouter(prefix="/approvals", tags=["approvals"])


def _load(db: Session, approval_id: str) -> Approval:
    # Expire first so a stale request can never be approved after its deadline.
    service.expire_stale(db)
    approval = db.get(Approval, approval_id)
    if approval is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=f"Approval {approval_id} not found")
    return approval


@router.get("", response_model=list[ApprovalOut])
def list_approvals(
    status_: ApprovalStatus | None = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
) -> list[ApprovalOut]:
    """Approvals, newest first, optionally filtered by status."""
    service.expire_stale(db)
    query = select(Approval).order_by(Approval.created_at.desc())
    if status_:
        query = query.where(Approval.status == status_)
    return [approval_out(a) for a in db.scalars(query)]


@router.get("/{approval_id}", response_model=ApprovalOut)
def get_approval(approval_id: str, db: Session = Depends(get_db)) -> ApprovalOut:
    return approval_out(_load(db, approval_id))


@router.post("/{approval_id}/approve", response_model=ApprovalOut)
def approve(
    approval_id: str,
    body: ApproveRequest,
    db: Session = Depends(get_db),
    gateway: Gateway = Depends(get_gateway),
) -> ApprovalOut:
    """Approve and execute the held call (409 if it is no longer pending)."""
    approval = _load(db, approval_id)
    try:
        service.approve(gateway, db, approval, body.decided_by, body.note, body.override_arguments)
    except service.ApprovalError as exc:
        raise HTTPException(exc.status_code, detail=exc.detail) from exc
    return approval_out(approval)


@router.post("/{approval_id}/deny", response_model=ApprovalOut)
def deny(approval_id: str, body: DenyRequest, db: Session = Depends(get_db)) -> ApprovalOut:
    approval = _load(db, approval_id)
    try:
        service.deny(db, approval, body.decided_by, body.note)
    except service.ApprovalError as exc:
        raise HTTPException(exc.status_code, detail=exc.detail) from exc
    return approval_out(approval)
