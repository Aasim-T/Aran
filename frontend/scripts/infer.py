"""Run EfficientDet-Lite0 once on the exact PNG bytes received on stdin."""

import hashlib
import io
import json
import os
import pathlib
import sys

import mediapipe as mp
import numpy as np
from PIL import Image


MODEL_NAME = "EfficientDet-Lite0 int8 v1"
MODEL_SHA256 = "0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb"
ZONE = [80, 80, 432, 432]
MAX_FRAME_BYTES = 1_048_576


def main():
    model_path = pathlib.Path(os.environ["AEGIS_VISION_MODEL"])
    model = model_path.read_bytes()
    if hashlib.sha256(model).hexdigest() != MODEL_SHA256:
        raise ValueError("Vision model does not match the pinned weights")
    frame = sys.stdin.buffer.read(MAX_FRAME_BYTES + 1)
    if not frame or len(frame) > MAX_FRAME_BYTES:
        raise ValueError("Expected a PNG no larger than 1 MB")
    with Image.open(io.BytesIO(frame), formats=["PNG"]) as image:
        if image.size != (512, 512):
            raise ValueError("Expected a 512 by 512 PNG")
        pixels = np.asarray(image.convert("RGB"))

    options = mp.tasks.vision.ObjectDetectorOptions(
        base_options=mp.tasks.BaseOptions(model_asset_buffer=model),
        category_allowlist=["person"],
        score_threshold=0.25,
        max_results=10,
    )
    with mp.tasks.vision.ObjectDetector.create_from_options(options) as detector:
        detected = detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=pixels))

    boxes = []
    for detection in detected.detections:
        box = detection.bounding_box
        center_x = box.origin_x + box.width / 2
        center_y = box.origin_y + box.height / 2
        boxes.append({
            "box": [box.origin_x, box.origin_y, box.width, box.height],
            "score": round(detection.categories[0].score, 4),
            "inZone": ZONE[0] <= center_x <= ZONE[2] and ZONE[1] <= center_y <= ZONE[3],
        })

    contrast = float(np.std(pixels.astype(np.float32).mean(axis=2)[80:432, 80:432]))
    if any(box["inZone"] and box["score"] >= 0.5 for box in boxes):
        finding = 1
    elif contrast < 8 or any(box["inZone"] for box in boxes):
        finding = 3
    else:
        finding = 2
    print(json.dumps({
        "frame": "0x" + hashlib.sha256(frame).hexdigest(),
        "model": "0x" + MODEL_SHA256,
        "name": MODEL_NAME,
        "finding": finding,
        "zone": ZONE,
        "contrast": round(contrast, 2),
        "detections": boxes,
    }))


if __name__ == "__main__":
    main()
