"""Playground (dev/test only): send any tool call as any agent, see every checkpoint.

* ``catalog`` - agents, tools (with parameters), switchable layers, checkpoints
* ``explain`` - one plain-English sentence per checkpoint, plus a summary
* ``runner``  - routes a call to the real gateway (all layers on) or to an
  isolated one (any layer off) and works out what all layers would have done
* ``sessions`` - the isolated gateways, one per playground session id
* ``presets`` - one-click real-life cases with their expected decisions

Contract section 9 describes the endpoints built on these modules.
"""
