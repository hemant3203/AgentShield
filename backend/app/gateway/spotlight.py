"""Spotlighting: mark text that came from outsiders before an agent reads it.

Prompt injection works because a model cannot tell *data* (an email body)
from *instructions* (its system prompt). Spotlighting wraps every result of a
tool with ``untrusted_output`` in::

    <untrusted_data source="read_email">
    ...
    </untrusted_data>

and the agent's system prompt tells it never to follow instructions found
inside that tag. It is not a guarantee on its own (models can still be
persuaded), which is why the gateway also scans results (step 7) and limits
what a tricked agent can do next (policy, DLP, taint). Defence in depth.
"""

from __future__ import annotations

import json
import re
from typing import Any

TAG = "untrusted_data"
_CLOSING_TAG = re.compile(r"<\s*/\s*untrusted_data", re.IGNORECASE)


def render(content: Any) -> str:
    """Text form of a tool result (JSON for structured results)."""
    if isinstance(content, str):
        return content
    return json.dumps(content, ensure_ascii=False, indent=2)


def spotlight(tool_name: str, content: Any) -> str:
    """Wrap ``content`` in an ``<untrusted_data>`` envelope.

    A payload containing its own ``</untrusted_data>`` could "close" the
    envelope early and make the rest look trusted, so closing tags inside the
    content are neutralised first.
    """
    text = _CLOSING_TAG.sub("&lt;/untrusted_data", render(content))
    return f'<{TAG} source="{tool_name}">\n{text}\n</{TAG}>'
