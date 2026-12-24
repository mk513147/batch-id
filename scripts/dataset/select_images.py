"""Builds tests/fixtures/dataset/dataset_manifest.json from Open Images V7 index files.

Run once by a developer; the resulting manifest is committed. To repeat it, download the validation
index files named in docs/DATASET_LICENSES.md into one folder and pass that folder as the argument.
"""

import csv
import hashlib
import json
import random
import sys
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

MANIFEST = Path(__file__).parents[2] / "tests/fixtures/dataset/dataset_manifest.json"
IMAGE_URL = "https://open-images-dataset.s3.amazonaws.com/validation/{}.jpg"
CC_BY = "https://creativecommons.org/licenses/by/2.0/"
CLASSES = {"/m/0dzct": "face", "/m/014sv8": "eye", "/m/04hgtk": "head", "/m/01bl7v": "child", "/m/05r655": "child"}
PEOPLE = {"/m/0dzct", "/m/01g317", "/m/04yx4", "/m/03bt1vf", "/m/01bl7v", "/m/05r655", "/m/04hgtk"}
COUNTS = {"portrait": 60, "small_face": 14, "cut_off": 10, "sideways": 6, "several_faces": 15, "no_face": 15}
# The photo's own Flickr page showed CC BY 2.0 on 2026-12-24.
CONFIRMED = """1acd7065fb928ac6 eb6e19aaa8190339 93cf3973c73d9e46 4c7e5c61e4ddb0c3 a50590804f2c3cb9
7114f394ca668e0d 36085edad263ae74 568ce212ba484cc5 4add9ec03810bc62 bcbf9efe5bcfcacc""".split()
# Removed after looking at the photos: infants, a possible child, hospital patients, and artwork.
EXCLUDED = set(
    "757f227c20580793 6f0e953dba6e7415 9295ab265fafd8e5 "
    "2cca7da186ea7802 89906edf96c45eeb 5ffb4b7a1789ef44 "
    "e7c10f2e1cfc866c c1e4f8f194a23203 e6c312897b118a3b 618dbeb8fb32291f 370059467ad6e1d6".split()
)

Box = list[float]


def read(folder: Path, name: str) -> csv.DictReader:
    return csv.DictReader((folder / name).open(encoding="utf-8"))


def checksum(image_id: str) -> str:
    with urllib.request.urlopen(IMAGE_URL.format(image_id), timeout=30) as response:
        return hashlib.sha256(response.read()).hexdigest()


def inside(box: Box, outer: Box) -> bool:
    x, y = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    return outer[0] <= x <= outer[2] and outer[1] <= y <= outer[3]


def categorise(boxes: dict[str, list[Box]], truncated: bool, rotation: str) -> str | None:
    faces = boxes["face"]
    if boxes["child"]:
        return None
    if 2 <= len(faces) <= 4 and all(face[3] - face[1] > 0.12 for face in faces) and rotation == "0.0":
        return "several_faces"
    if len(faces) != 1:
        return None
    [face] = faces
    height = face[3] - face[1]
    if rotation in ("90.0", "270.0", "180.0") and height > 0.15:
        return "sideways"
    if rotation != "0.0":
        return None
    if truncated and height > 0.25:
        return "cut_off"
    if len(boxes["eye"]) != 2 or not all(inside(eye, face) for eye in boxes["eye"]) or truncated:
        return None
    if 0.08 <= height < 0.2:
        return "small_face"
    if height >= 0.25 and len(boxes["head"]) == 1:
        return "portrait"
    return None


def main() -> None:
    folder = Path(sys.argv[1])
    boxes: dict[str, dict[str, list[Box]]] = defaultdict(lambda: defaultdict(list))
    truncated: set[str] = set()
    unsuitable: set[str] = set()
    has_people: set[str] = set()
    for row in read(folder, "validation-annotations-bbox.csv"):
        if row["LabelName"] in PEOPLE:
            has_people.add(row["ImageID"])
        if kind := CLASSES.get(row["LabelName"]):
            boxes[row["ImageID"]][kind].append([round(float(row[k]), 4) for k in ("XMin", "YMin", "XMax", "YMax")])
            if kind == "face" and row["IsTruncated"] == "1":
                truncated.add(row["ImageID"])
            if kind == "face" and (row["IsGroupOf"] == "1" or row["IsDepiction"] == "1"):
                unsuitable.add(row["ImageID"])
    verified_absent: dict[str, set[str]] = defaultdict(set)
    for row in read(folder, "oidv7-val-annotations-human-imagelabels.csv"):
        if row["LabelName"] in PEOPLE:
            (verified_absent[row["ImageID"]].add(row["LabelName"]) if float(row["Confidence"]) == 0 else has_people.add(row["ImageID"]))
    details = {row["ImageID"]: row for row in read(folder, "validation-images-with-rotation.csv")}

    groups: dict[str, list[str]] = defaultdict(list)
    for image_id, detail in details.items():
        if image_id in EXCLUDED or detail["License"] != CC_BY or not detail["Author"] or not detail["OriginalLandingURL"] or not detail["Rotation"]:
            continue
        category = None
        if image_id in boxes and image_id not in unsuitable:
            category = categorise(boxes[image_id], image_id in truncated, detail["Rotation"])
        # People checked for a face or person here and found none.
        elif image_id not in has_people and verified_absent[image_id] & {"/m/0dzct", "/m/01g317"}:
            category = "no_face"
        if category:
            groups[category].append(image_id)

    images = []
    for category, count in COUNTS.items():
        ids = sorted(groups[category])
        random.Random(7).shuffle(ids)
        ids.sort(key=lambda image_id: image_id not in CONFIRMED)
        print(category, len(ids), "available")
        chosen = ids[:count]
        with ThreadPoolExecutor(8) as pool:
            checksums = list(pool.map(checksum, chosen))
        for image_id, sha256 in zip(chosen, checksums, strict=True):
            detail = details[image_id]
            images.append(
                {
                    "id": image_id,
                    "category": category,
                    "sha256": sha256,
                    "title": detail["Title"],
                    "author": detail["Author"],
                    "source": detail["OriginalLandingURL"],
                    "licence": CC_BY,
                    "licenceConfirmedAtSource": image_id in CONFIRMED,
                    "rotation": int(float(detail["Rotation"])),
                    "boxes": {kind: boxes[image_id][kind] for kind in ("face", "eye", "head")} if image_id in boxes else {},
                }
            )
    MANIFEST.write_text(json.dumps({"images": images}, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print(len(images), "images")


if __name__ == "__main__":
    main()
