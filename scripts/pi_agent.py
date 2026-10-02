"""Start the authenticated Disaster Drone Raspberry Pi agent."""

from __future__ import annotations

import os
from pathlib import Path
import sys

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from ai.agent.server import serve


if __name__ == "__main__":
    serve(
        PROJECT_ROOT,
        os.environ.get("PI_AGENT_HOST", "0.0.0.0"),
        int(os.environ.get("PI_AGENT_PORT", "8765")),
        os.environ.get("PI_AGENT_TOKEN", ""),
    )
