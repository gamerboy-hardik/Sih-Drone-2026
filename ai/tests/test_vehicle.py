from __future__ import annotations

from datetime import datetime, timedelta, timezone
import asyncio
import unittest

from ai.detection.event_builder import build_detection_event
from ai.vehicle.provider import NullVehicleProvider, create_vehicle_provider
from ai.vehicle.mavsdk_provider import MavsdkVehicleProvider
from ai.vehicle.state import VehicleState


class VehicleProviderTests(unittest.TestCase):
    def test_null_provider_is_safe_default(self):
        provider = create_vehicle_provider({})
        provider.start()
        state = provider.snapshot()
        provider.stop()
        self.assertIsInstance(provider, NullVehicleProvider)
        self.assertFalse(state.connected)
        self.assertEqual(state.vehicle_source, "unavailable")
        self.assertIsNone(state.latitude)

    def test_simulated_state_is_explicit_and_preserves_missing_values(self):
        state = VehicleState(
            timestamp=datetime.now(timezone.utc).isoformat(),
            connected=True,
            vehicle_source="px4_sitl",
            latitude=None,
            longitude=None,
        )
        wire = state.to_wire(max_age_seconds=10)
        self.assertTrue(wire["fresh"])
        self.assertEqual(wire["vehicle_source"], "px4_sitl")
        self.assertIsNone(wire["battery_percentage"])

    def test_mavsdk_provider_configuration_preserves_explicit_sitl_source(self):
        provider = create_vehicle_provider({
            "VEHICLE_PROVIDER": "mavsdk",
            "VEHICLE_SOURCE": "px4_sitl",
            "MAVSDK_SYSTEM_ADDRESS": "udpin://127.0.0.1:15540",
        })
        self.assertEqual(provider.vehicle_source, "px4_sitl")
        self.assertEqual(provider.system_address, "udpin://127.0.0.1:15540")
        self.assertFalse(provider.snapshot().connected)

    def test_mavsdk_connection_failure_is_logged_without_terminating_provider(self):
        provider = None

        def fail_factory():
            provider._stop.set()
            raise RuntimeError("diagnostic connection failure")

        provider = MavsdkVehicleProvider(
            "udpin://127.0.0.1:15540", "px4_sitl", system_factory=fail_factory,
        )
        with self.assertLogs("ai.vehicle.mavsdk_provider", level="WARNING") as captured:
            asyncio.run(provider._run())
        self.assertIn("diagnostic connection failure", " ".join(captured.output))
        self.assertFalse(provider.snapshot().connected)

    def test_malformed_position_is_removed_not_clamped_or_invented(self):
        state = VehicleState(
            timestamp=datetime.now(timezone.utc).isoformat(),
            connected=True,
            vehicle_source="px4_sitl",
            latitude=91,
            longitude=12,
            heading_deg=999,
            battery_percentage=-1,
        ).sanitized()
        self.assertIsNone(state.latitude)
        self.assertIsNone(state.longitude)
        self.assertIsNone(state.heading_deg)
        self.assertIsNone(state.battery_percentage)

    def test_detection_without_vehicle_keeps_nullable_coordinates(self):
        event = self._event(VehicleState.unavailable())
        self.assertEqual(event["source"], "hawkeye_rgb")
        self.assertEqual(event["vehicle_source"], "unavailable")
        self.assertIsNone(event["latitude"])
        self.assertIsNone(event["longitude"])
        self.assertIsNone(event["altitude"])

    def test_detection_attaches_fresh_sitl_aircraft_position(self):
        state = VehicleState(
            timestamp=datetime.now(timezone.utc).isoformat(), connected=True, vehicle_source="px4_sitl",
            latitude=47.3977, longitude=8.5456, absolute_altitude_m=488.2,
        )
        event = self._event(state)
        self.assertEqual(event["source"], "hawkeye_rgb")
        self.assertEqual(event["vehicle_source"], "px4_sitl")
        self.assertEqual(event["latitude"], 47.3977)
        self.assertEqual(event["altitude"], 488.2)

    def test_stale_position_is_not_attached(self):
        stale = VehicleState(
            timestamp=(datetime.now(timezone.utc) - timedelta(seconds=60)).isoformat(),
            connected=True, vehicle_source="px4_sitl", latitude=47, longitude=8, absolute_altitude_m=500,
        )
        event = self._event(stale)
        self.assertFalse(event["vehicle_state"]["fresh"])
        self.assertIsNone(event["latitude"])
        self.assertIsNone(event["longitude"])
        self.assertIsNone(event["altitude"])

    @staticmethod
    def _event(state):
        return build_detection_event(
            detection_id="20260924_184932_946708",
            timestamp="2026-09-24T18:49:32+00:00",
            camera="/dev/video0",
            detections=[{"type": "person", "confidence": 0.9, "bbox": {"x": 1, "y": 2, "width": 3, "height": 4}}],
            evidence_image="test.jpg",
            vehicle_state=state,
            state_max_age_seconds=10,
        )


if __name__ == "__main__":
    unittest.main()
