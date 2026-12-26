# Dataset licences

The face detection tests use 120 photos from one dataset. They are for local testing only. They are not used for training, are never shipped, and are not committed to Git.

| | |
|---|---|
| Dataset | [Open Images V7](https://storage.googleapis.com/openimages/web/index.html), validation set |
| Downloaded | 2026-12-24 |
| Image files | `https://open-images-dataset.s3.amazonaws.com/validation/<id>.jpg`, at most 1024 pixels on the longer side |
| Image licence | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/), as recorded by Google |
| Annotation licence | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), Google LLC |
| Number of images | 120: 60 portraits, 14 small faces, 10 cut-off faces, 6 sideways, 15 with several faces, 15 without people |
| Annotation format | Boxes drawn by people around faces, eyes and heads, as fractions of the image |
| File names | `<id>.jpg` for each `id` in `tests/fixtures/dataset/dataset_manifest.json` |
| Intended use | Measuring face detection, alignment and cropping |

## Attribution

The manifest records the title, author, source page and licence of every photo, and a checksum. Annotations: Open Images, Google LLC, reduced to face, eye and head boxes. Keep the manifest with the photos wherever they are copied.

## How sure the licences are

Google does not guarantee the licence of each image and asks users to verify it. For **10 photos** the licence was confirmed on the photo's own Flickr page (`licenceConfirmedAtSource: true`). For the other **110** it relies on Google's record, because Flickr refuses automated checks. The project owner accepted this for local testing on 2026-12-24.

## Restrictions

- CC BY 2.0 allows copying, changing and commercial use, with attribution. It does not cover the privacy or publicity rights of the people shown.
- Do not show these photos in the application, documentation or marketing. Do not upload them anywhere.
- Photos labelled as showing children were left out, and the selection was checked by eye. `scripts/dataset/select_images.py` lists those removed.

## Recreating the set

`npm run dataset:download` downloads the listed photos and checks them. To select again, download these files from `https://storage.googleapis.com/openimages/` into one folder, and pass that folder to `scripts/dataset/select_images.py`, which needs only Python 3.13:

- `v5/validation-annotations-bbox.csv`
- `2018_04/validation/validation-images-with-rotation.csv`
- `v7/oidv7-val-annotations-human-imagelabels.csv`
