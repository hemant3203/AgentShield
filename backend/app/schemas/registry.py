"""Tool registry schemas (contract section 6)."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.common import Capability


class ToolOut(BaseModel):
    name: str
    description: str
    capabilities: list[Capability]
    untrusted_output: bool
    description_hash: str
    pinned_hash: str | None
    pin_status: Literal["pinned", "changed", "unpinned"]


class PinRequest(BaseModel):
    actor: str = Field(default="dashboard", min_length=1, max_length=128)
