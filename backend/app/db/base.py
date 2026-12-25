"""Declarative base class shared by all ORM models."""

from __future__ import annotations

from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    """Base class for every table. ``Base.metadata`` drives ``create_all``."""
