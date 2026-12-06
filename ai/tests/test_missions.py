from __future__ import annotations

import asyncio
import io
import json
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.error import URLError

from ai.missions.client import MissionApiClient, api_root
from ai.missions.executor import MavsdkMissionExecutor
from ai.missions.model import Mission, assert_sitl_execution
from ai.missions.worker import MissionWorker


def mission_data(**overrides):
    value = {
        "id": "11111111-1111-4111-8111-111111111111",
        "name": "SITL test",
        "status": "uploading",
        "environment": "px4_sitl",
        "completion_action": "rtl",
        "execution_token": "22222222-2222-4222-8222-222222222222",
        "cancel_requested_at": None,
        "waypoints": [
            {"sequence": 0, "latitude": 47.3977, "longitude": 8.5456, "relative_altitude_m": 10,
             "acceptance_radius_m": 2, "speed_mps": 4},
            {"sequence": 1, "latitude": 47.3978, "longitude": 8.5458, "relative_altitude_m": 12,
             "acceptance_radius_m": None, "speed_mps": None},
        ],
    }
    value.update(overrides)
    return value


class FakeMissionItem:
    class CameraAction:
        NONE = "none"

    class VehicleAction:
        TAKEOFF = "takeoff"
        NONE = "none"

    def __init__(self, *args):
        self.args = args


class FakeMissionPlan:
    def __init__(self, items):
        self.mission_items = items


async def stream(*values):
    for value in values:
        yield value


class FakeVehicle:
    def __init__(self, progress=None):
        self.calls = []
        self.core = SimpleNamespace(connection_state=lambda: stream(SimpleNamespace(is_connected=True)))
        self.telemetry = SimpleNamespace(health=lambda: stream(SimpleNamespace(
            is_global_position_ok=True, is_home_position_ok=True,
        )))
        values = progress or [SimpleNamespace(current=1, total=2), SimpleNamespace(current=2, total=2)]

        async def call(name, *args):
            self.calls.append((name, *args))

        self.mission = SimpleNamespace(
            set_return_to_launch_after_mission=lambda enabled: call("rtl_after", enabled),
            upload_mission=lambda plan: call("upload", plan),
            start_mission=lambda: call("start"),
            pause_mission=lambda: call("pause"),
            mission_progress=lambda: stream(*values),
        )
        self.action = SimpleNamespace(
            arm=lambda: call("arm"),
            return_to_launch=lambda: call("rtl"),
        )

    async def connect(self, *, system_address):
        self.calls.append(("connect", system_address))


class MissionModelTests(unittest.TestCase):
    def test_model_preserves_order_and_optional_fields(self):
        mission = Mission.from_dict(mission_data())
        self.assertEqual([item.sequence for item in mission.waypoints], [0, 1])
        self.assertEqual(mission.waypoints[0].speed_mps, 4)
        self.assertIsNone(mission.waypoints[1].acceptance_radius_m)

    def test_model_rejects_invalid_coordinates_altitude_and_order(self):
        for waypoint in (
            {"sequence": 0, "latitude": 91, "longitude": 0, "relative_altitude_m": 10},
            {"sequence": 0, "latitude": 0, "longitude": 0, "relative_altitude_m": 121},
            {"sequence": 3, "latitude": 0, "longitude": 0, "relative_altitude_m": 10},
        ):
            with self.subTest(waypoint=waypoint), self.assertRaises(ValueError):
                Mission.from_dict(mission_data(waypoints=[waypoint]))

    def test_sitl_guard_fails_closed_for_hardware_or_missing_source(self):
        assert_sitl_execution("px4_sitl", "px4_sitl")
        for source in ("px4_hardware", "unavailable", ""):
            with self.subTest(source=source), self.assertRaises(PermissionError):
                assert_sitl_execution(source, "px4_sitl")

    def test_backend_url_normalizes_existing_event_endpoints(self):
        self.assertEqual(api_root("http://host:3000/api/detections"), "http://host:3000/api")
        self.assertEqual(api_root("http://host:3000/api"), "http://host:3000/api")

    def test_client_retries_transient_failure_then_deserializes_claim(self):
        payload = json.dumps(mission_data()).encode()

        class Response(io.BytesIO):
            status = 200
            def __enter__(self): return self
            def __exit__(self, *args): self.close()

        with patch("ai.missions.client.request.urlopen", side_effect=[URLError("offline"), Response(payload)]) as send:
            mission = MissionApiClient("http://host:3000/api", attempts=2, backoff_seconds=0).claim()
        self.assertEqual(mission.id, mission_data()["id"])
        self.assertEqual(send.call_count, 2)

    def test_client_uses_server_side_ingestion_credential(self):
        payload = json.dumps(mission_data()).encode()

        class Response(io.BytesIO):
            status = 200
            def __enter__(self): return self
            def __exit__(self, *args): self.close()

        token = "i" * 43
        with patch.dict("os.environ", {"BACKEND_INGEST_TOKEN": token}), \
             patch("ai.missions.client.request.urlopen", return_value=Response(payload)) as send:
            MissionApiClient("http://host:3000/api").claim()
        self.assertEqual(send.call_args.args[0].headers["Authorization"], f"Bearer {token}")


class MissionExecutorTests(unittest.IsolatedAsyncioTestCase):
    def executor(self, vehicle, source="px4_sitl"):
        return MavsdkMissionExecutor(
            "udpin://0.0.0.0:14540", source, system_factory=lambda: vehicle,
            sdk_types_factory=lambda: (FakeMissionItem, FakeMissionPlan), connect_attempts=1,
        )

    async def test_success_uploads_arms_starts_reports_progress_and_configures_rtl(self):
        vehicle = FakeVehicle()
        statuses = []
        progress = []
        result = await self.executor(vehicle).execute(
            Mission.from_dict(mission_data()),
            lambda status: self._append(statuses, status),
            lambda current, total: self._append(progress, (current, total)),
            lambda: self._value(False),
        )
        self.assertEqual(result, "completed")
        self.assertEqual(statuses, ["uploaded", "starting", "active"])
        self.assertEqual(progress, [(1, 2), (2, 2)])
        names = [call[0] for call in vehicle.calls]
        self.assertLess(names.index("upload"), names.index("arm"))
        self.assertLess(names.index("arm"), names.index("start"))
        plan = next(call[1] for call in vehicle.calls if call[0] == "upload")
        self.assertEqual(plan.mission_items[0].args[-1], FakeMissionItem.VehicleAction.TAKEOFF)
        self.assertIn(("rtl_after", True), vehicle.calls)

    async def test_cancellation_pauses_then_commands_rtl(self):
        vehicle = FakeVehicle()
        checks = 0

        async def cancelled():
            nonlocal checks
            checks += 1
            return checks >= 3

        result = await self.executor(vehicle).execute(
            Mission.from_dict(mission_data()), lambda status: self._value(None),
            lambda current, total: self._value(None), cancelled,
        )
        self.assertEqual(result, "cancelled")
        names = [call[0] for call in vehicle.calls]
        self.assertIn("pause", names)
        self.assertIn("rtl", names)

    async def test_hardware_guard_runs_before_system_creation(self):
        made = False

        def factory():
            nonlocal made
            made = True
            return FakeVehicle()

        executor = MavsdkMissionExecutor("udpin://0.0.0.0:14540", "px4_hardware", system_factory=factory)
        with self.assertRaises(PermissionError):
            await executor.execute(
                Mission.from_dict(mission_data()), lambda status: self._value(None),
                lambda current, total: self._value(None), lambda: self._value(False),
            )
        self.assertFalse(made)

    @staticmethod
    async def _append(items, value):
        items.append(value)

    @staticmethod
    async def _value(value):
        return value


class FakeClient:
    def __init__(self, mission):
        self.mission = mission
        self.updates = []

    def claim(self):
        return self.mission

    def get(self, mission_id):
        return {"cancel_requested_at": None}

    def update_status(self, mission, status, **values):
        self.updates.append((status, values))
        return {}


class FailingExecutor:
    vehicle_source = "px4_sitl"

    async def execute(self, mission, on_status, on_progress, is_cancel_requested):
        raise RuntimeError("synthetic upload failure")


class MissionWorkerTests(unittest.IsolatedAsyncioTestCase):
    async def test_worker_reports_executor_error_without_crashing(self):
        client = FakeClient(Mission.from_dict(mission_data()))
        worker = MissionWorker(client, FailingExecutor())
        self.assertTrue(await worker.run_once())
        self.assertEqual(client.updates[-1][0], "failed")
        self.assertIn("synthetic upload failure", client.updates[-1][1]["error_message"])


if __name__ == "__main__":
    unittest.main()
