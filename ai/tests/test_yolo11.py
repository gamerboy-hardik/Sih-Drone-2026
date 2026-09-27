import unittest

import numpy as np

from ai.detection.yolo11 import (
    nms_indices,
    parse_yolo11_output,
    person_candidates,
    postprocess_person_detections,
    preprocess_image,
    scale_bbox,
)


def synthetic_output(*predictions):
    """Build the observed YOLO11 [1, 84, anchors] output shape."""
    output = np.zeros((1, 84, len(predictions)), dtype=np.float32)
    for anchor, prediction in enumerate(predictions):
        x, y, width, height, class_id, confidence = prediction
        output[0, :4, anchor] = [x, y, width, height]
        output[0, 4 + class_id, anchor] = confidence
    return output


class PreprocessingTests(unittest.TestCase):
    def test_preprocessing_shape_type_range_and_channel_order(self):
        frame = np.zeros((2, 3, 3), dtype=np.uint8)
        frame[:, :] = [0, 127, 255]  # BGR
        tensor = preprocess_image(frame, input_size=4)
        self.assertEqual(tensor.shape, (1, 3, 4, 4))
        self.assertEqual(tensor.dtype, np.float32)
        self.assertGreaterEqual(float(tensor.min()), 0.0)
        self.assertLessEqual(float(tensor.max()), 1.0)
        np.testing.assert_allclose(tensor[0, :, 0, 0], [1.0, 127 / 255, 0.0], rtol=0, atol=1e-6)


class OutputParsingTests(unittest.TestCase):
    def test_output_is_transposed_to_anchor_rows(self):
        output = synthetic_output((100, 200, 20, 40, 0, 0.75), (300, 400, 50, 60, 1, 0.9))
        parsed = parse_yolo11_output(output)
        self.assertEqual(parsed.shape, (2, 84))
        np.testing.assert_array_equal(parsed[0, :4], [100, 200, 20, 40])

    def test_non_person_class_is_filtered(self):
        output = synthetic_output((100, 100, 20, 20, 1, 0.99))
        boxes, scores = person_candidates(output, 640, 640)
        self.assertEqual(boxes, [])
        self.assertEqual(scores, [])

    def test_threshold_is_inclusive_and_lower_score_is_filtered(self):
        output = synthetic_output(
            (100, 100, 20, 20, 0, 0.40),
            (200, 200, 20, 20, 0, 0.3999),
        )
        boxes, scores = person_candidates(output, 640, 640)
        self.assertEqual(len(boxes), 1)
        self.assertAlmostEqual(scores[0], 0.40, places=6)

    def test_bbox_xywh_conversion(self):
        bbox = scale_bbox(np.array([320, 320, 200, 100], dtype=np.float32), 640, 640)
        self.assertEqual(bbox, [220, 270, 200, 100])

    def test_bbox_scales_back_to_original_frame(self):
        bbox = scale_bbox(np.array([320, 320, 320, 320], dtype=np.float32), 1280, 720)
        self.assertEqual(bbox, [320, 180, 640, 360])

    def test_nms_suppresses_overlapping_lower_score_box(self):
        kept = nms_indices([[10, 10, 100, 100], [12, 12, 100, 100]], [0.9, 0.8])
        self.assertEqual(kept, [0])

    def test_empty_output_produces_no_detections(self):
        detections = postprocess_person_detections(np.zeros((1, 84, 0), dtype=np.float32), 1280, 720)
        self.assertEqual(detections, [])

    def test_multiple_non_overlapping_people_are_retained(self):
        output = synthetic_output(
            (100, 100, 50, 50, 0, 0.91),
            (500, 500, 60, 80, 0, 0.82),
        )
        detections = postprocess_person_detections(output, 640, 640)
        self.assertEqual(len(detections), 2)
        self.assertEqual([item["confidence"] for item in detections], [0.91, 0.82])
        self.assertEqual(detections[0]["bbox"], {"x": 75, "y": 75, "width": 50, "height": 50})


if __name__ == "__main__":
    unittest.main()

