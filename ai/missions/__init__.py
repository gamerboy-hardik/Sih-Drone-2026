"""SITL-only autonomous mission orchestration."""

from .model import Mission, MissionWaypoint, assert_sitl_execution

__all__ = ["Mission", "MissionWaypoint", "assert_sitl_execution"]
