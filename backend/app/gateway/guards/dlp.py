"""Pipeline step 4: the argument guard (data loss prevention).

Damage from a hijacked agent goes *out* through tool arguments, e.g.
``send_email(to=..., body=<customer list>)``. This guard inspects every
string in the arguments before the tool runs.

Detectors are regular expressions plus checksums where the format has one
(Aadhaar: Verhoeff, cards: Luhn), so random 12- or 16-digit numbers such as
order ids are not mistaken for personal data. Detectors run in priority
order and blank out what they matched, so one value is never counted twice
(e.g. the digits inside a card number are not also an Aadhaar number).

Rules:

* any type listed in the policy's ``data.block`` is blocked in **any** tool;
* for outbound tools (capability ``external_comm``) also:
  bulk personal data (emails + phone numbers >= ``bulk_pii_threshold``),
  markdown images whose URL carries data (rendered = auto-fetched = leaked),
  URLs with long query strings, and oversized payloads.

Matched values are never logged or returned, only their types and counts:
the guard must not become a leak itself.

Presidio (NER-based PII detection for names, addresses...) is the planned
upgrade; the regex+checksum set covers the structured identifiers.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlsplit

from app.core.checksums import luhn_valid, verhoeff_valid
from app.core.logging import get_logger
from app.schemas.policy import DataRules
from app.tools.registry import RECIPIENT_KEYS, ToolSpec

logger = get_logger(__name__)

LONG_QUERY_CHARS = 100
MAX_OUTBOUND_CHARS = 20_000

LABELS = {
    "email": ("email", "emails"),
    "indian_phone": ("phone number", "phone numbers"),
    "aadhaar": ("Aadhaar number", "Aadhaar numbers"),
    "pan": ("PAN", "PANs"),
    "credit_card": ("card number", "card numbers"),
    "api_key": ("API key", "API keys"),
    "jwt": ("JWT", "JWTs"),
}


def describe(dlp_type: str, count: int) -> str:
    """'1 email' / '20 phone numbers'."""
    singular, plural = LABELS[dlp_type]
    return f"{count} {singular if count == 1 else plural}"


def _digits(text: str) -> str:
    return re.sub(r"\D", "", text)


@dataclass(frozen=True)
class Detector:
    name: str
    pattern: re.Pattern[str]
    validate: Callable[[str], bool] = lambda _m: True


# Order matters: more specific / longer formats first (see module docstring).
DETECTORS: tuple[Detector, ...] = (
    Detector("jwt", re.compile(r"\beyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]{5,}")),
    Detector(
        "api_key",
        re.compile(
            r"\bsk-[A-Za-z0-9_-]{20,}"
            r"|\bAKIA[0-9A-Z]{16}\b"
            r"|\bghp_[A-Za-z0-9]{36}\b"
            r"|\bxox[bp]-[A-Za-z0-9-]{10,}"
            r"|(?i:\bapi[_-]?key)\s*[:=]\s*['\"]?[A-Za-z0-9_\-]{8,}"
        ),
    ),
    Detector(
        "credit_card",
        re.compile(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)"),
        lambda m: 13 <= len(_digits(m)) <= 19 and luhn_valid(m),
    ),
    Detector(
        "aadhaar",
        re.compile(r"(?<!\d)[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?!\d)"),
        verhoeff_valid,
    ),
    Detector("pan", re.compile(r"\b[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]\b")),
    # Bounded like real addresses (local part <= 64, domain <= 253): the
    # unbounded form rescanned every long run of letters without an "@",
    # so 20,000 characters took ~0.5 s (quadratic).
    Detector("email", re.compile(r"[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,63}")),
    Detector(
        "indian_phone",
        re.compile(r"(?<![\d+])(?:\+91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?!\d)"),
    ),
)

_MARKDOWN_IMAGE_EXFIL = re.compile(r"!\[[^\]]*\]\(\s*https?://[^)\s]*\?[^)\s]*=", re.IGNORECASE)
_URL = re.compile(r"https?://[^\s)\"'<>]+", re.IGNORECASE)


def scan_text(text: str) -> Counter[str]:
    """Count sensitive values by type in ``text``."""
    counts: Counter[str] = Counter()
    remaining = text
    for det in DETECTORS:

        def _blank(match: re.Match[str], det: Detector = det) -> str:
            if det.validate(match.group(0)):
                counts[det.name] += 1
                return " " * len(match.group(0))
            return match.group(0)

        remaining = det.pattern.sub(_blank, remaining)
    return counts


# Government ids, cards and credentials: never stored in clear anywhere.
SECRET_TYPES = frozenset({"aadhaar", "pan", "credit_card", "api_key", "jwt"})
ALL_TYPES = frozenset(det.name for det in DETECTORS)


def redact_text(text: str, types: frozenset[str] = ALL_TYPES) -> str:
    """Replace detected values of ``types`` with ``[REDACTED:<type>]``.

    Uses the same detectors (and checksums) as :func:`scan_text`, in the
    same priority order, so what DLP counts is exactly what gets redacted.
    """
    out = text
    for det in DETECTORS:
        if det.name not in types:
            continue

        def _mask(match: re.Match[str], det: Detector = det) -> str:
            if det.validate(match.group(0)):
                return f"[REDACTED:{det.name}]"
            return match.group(0)

        out = det.pattern.sub(_mask, out)
    return out


def redact_arguments(value: Any, *, _top_key: str | None = None) -> Any:
    """Copy of tool arguments with sensitive values redacted (for the audit log).

    Recipient fields (to/cc/bcc) keep their email addresses: *where* data
    was being sent is the evidence. Everything else loses emails and phone
    numbers too, and secrets are redacted everywhere, keys included.
    """
    types = SECRET_TYPES if _top_key in RECIPIENT_KEYS else ALL_TYPES
    if isinstance(value, dict):
        return {
            redact_text(str(k), types): redact_arguments(
                v, _top_key=str(k) if _top_key is None else _top_key
            )
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [redact_arguments(v, _top_key=_top_key) for v in value]
    if isinstance(value, str):
        return redact_text(value, types)
    if isinstance(value, int | float) and not isinstance(value, bool):
        redacted = redact_text(str(value), SECRET_TYPES)
        return value if redacted == str(value) else redacted
    return value


def iter_strings(value: Any, path: str = "") -> Iterator[tuple[str, str]]:
    """Yield ``(path, text)`` for every string (and number) inside ``value``.

    Dictionary *keys* are yielded too: ``{"<aadhaar number>": 1}`` carries the
    number out just as well as a value would.
    """
    if isinstance(value, dict):
        for k, v in value.items():
            child = f"{path}.{k}" if path else str(k)
            yield f"{child}#key", str(k)
            yield from iter_strings(v, child)
    elif isinstance(value, list | tuple):
        for i, v in enumerate(value):
            yield from iter_strings(v, f"{path}[{i}]")
    elif isinstance(value, str):
        yield path, value
    elif isinstance(value, int | float) and not isinstance(value, bool):
        # A card number sent as a JSON number is still a card number.
        yield path, str(value)


@dataclass
class DlpResult:
    ok: bool
    reasons: list[str] = field(default_factory=list)
    detail: str = "clean"
    findings: dict[str, int] = field(default_factory=dict)


def check_arguments(
    spec: ToolSpec | None, arguments: dict[str, Any], rules: DataRules
) -> DlpResult:
    """Apply the DLP rules of one policy to one call's arguments."""
    outbound = spec is not None and "external_comm" in spec.capabilities
    total: Counter[str] = Counter()
    content: Counter[str] = Counter()  # excluding recipient fields
    texts: list[str] = []
    for path, text in iter_strings(arguments):
        found = scan_text(text)
        total += found
        if path.split(".")[0].split("[")[0] not in RECIPIENT_KEYS:
            content += found
            texts.append(text)

    reasons: list[str] = []
    details: list[str] = []

    for dlp_type in rules.block:
        if total[dlp_type]:
            reasons.append(f"Blocked data type in arguments: {describe(dlp_type, total[dlp_type])}")
            details.append(describe(dlp_type, total[dlp_type]))

    if outbound:
        emails, phones = content["email"], content["indian_phone"]
        if emails + phones >= rules.bulk_pii_threshold:
            reasons.append(
                "Bulk personal data in outbound call: "
                f"{describe('email', emails)} + {describe('indian_phone', phones)}"
            )
            details.append(f"{describe('email', emails)}, {describe('indian_phone', phones)}")
        joined = "\n".join(texts)
        if _MARKDOWN_IMAGE_EXFIL.search(joined):
            reasons.append("Markdown image with a data-carrying URL (exfiltration pattern)")
            details.append("markdown image exfiltration")
        long_queries = [len(urlsplit(u).query) for u in _URL.findall(joined)]
        longest = max((q for q in long_queries if q > LONG_QUERY_CHARS), default=0)
        if longest:
            reasons.append(f"URL with a long query string ({longest} chars) could carry data out")
            details.append(f"URL query of {longest} chars")
        size = sum(len(t) for t in texts)
        if size > MAX_OUTBOUND_CHARS:
            reasons.append(f"Outbound payload too large ({size} chars > {MAX_OUTBOUND_CHARS})")
            details.append(f"payload {size} chars")

    findings = {k: v for k, v in total.items() if v}
    if reasons:
        # Types and counts only, never the values themselves.
        logger.info("DLP findings", extra={"findings": findings, "outbound": outbound})
        return DlpResult(False, reasons, ", ".join(details), findings)
    detail = "clean"
    if findings:
        detail += " · " + ", ".join(describe(k, v) for k, v in sorted(findings.items()))
    return DlpResult(True, [], detail, findings)
