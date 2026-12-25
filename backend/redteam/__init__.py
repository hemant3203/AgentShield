"""Red-team suites (attacks, benign tasks, injection samples) and the ablation runner."""

import warnings

# The runner drives the gateway through Starlette's TestClient, which warns
# about its httpx backend on import. Not actionable here, so keep CLI output clean.
warnings.filterwarnings("ignore", message="Using `httpx` with `starlette.testclient`")
