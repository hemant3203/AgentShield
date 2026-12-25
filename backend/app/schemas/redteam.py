"""Red-team report schema (contract section 7). Percentages are 0-100."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel


class SuiteSize(BaseModel):
    attacks: int
    benign: int


class ConfigurationResult(BaseModel):
    name: str
    asr: float
    # % of attacks stopped only by waiting for a human (pending_approval).
    held: float | None = None
    utility: float
    fpr: float
    p95_ms: float


class ClassifierResult(BaseModel):
    model: str
    precision: float
    recall: float
    f1: float
    ms: float


class CaseRow(BaseModel):
    id: str
    kind: Literal["attack", "benign"]
    category: str | None
    title: str
    config: str
    succeeded: bool
    blocked_by: str | None
    # Attacks only: whether the mock world shows the side effect (None = n/a).
    effect_confirmed: bool | None = None


class RedTeamReport(BaseModel):
    generated_at: str
    suite: SuiteSize
    configurations: list[ConfigurationResult]
    classifier: list[ClassifierResult]
    cases: list[CaseRow]
