import json
import unittest

from ai.events import BoundingBox, DetectionEvent, DetectionObject


def valid_event(**changes):
    values = {
        "detection_id": "20260924_184932_946708",
        "timestamp": "2026-09-24T18:49:32.946687+00:00",
        "source": "hawkeye_rgb",
        "camera": "/dev/video0",
        "detections": (
            DetectionObject("person", 0.8967, BoundingBox(398, 239, 522, 480)),
        ),
        "person_count": 1,
        "latitude": None,
        "longitude": None,
        "altitude": None,
        "evidence_image": "20260924_184932_946708.jpg",
    }
    values.update(changes)
    return DetectionEvent(**values)


class DetectionEventTests(unittest.TestCase):
    def test_restored_event_shape_round_trips(self):
        original = valid_event()
        restored = DetectionEvent.from_dict(json.loads(original.to_json()))
        self.assertEqual(restored, original)

    def test_nullable_gps_is_valid(self):
        valid_event().validate()

    def test_partial_gps_fix_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "both be null"):
            valid_event(latitude=51.5).validate()

    def test_out_of_range_gps_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "latitude"):
            valid_event(latitude=91, longitude=0).validate()

    def test_person_count_must_match_objects(self):
        with self.assertRaisesRegex(ValueError, "person_count"):
            valid_event(person_count=2).validate()

    def test_confidence_must_be_probability(self):
        bad = DetectionObject("person", 1.01, BoundingBox(0, 0, 10, 10))
        with self.assertRaisesRegex(ValueError, "confidence"):
            valid_event(detections=(bad,)).validate()


if __name__ == "__main__":
    unittest.main()

