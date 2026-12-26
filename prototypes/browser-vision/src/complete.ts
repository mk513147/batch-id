/**
 * False if the end of a photo is missing, as after an interrupted copy. Safari shows such photos with
 * the missing part grey instead of refusing them.
 */
export function isComplete(file: Uint8Array): boolean {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file.length < 12) return false;
  if (view.getUint16(0) === 0xffd8) return hasJpegEnd(view);
  if (view.getUint32(0) === 0x89504e47) return hasPngEnd(view);
  if (view.getUint32(0) === 0x52494646) return view.getUint32(4, true) + 8 <= file.length;
  return false;
}

function hasJpegEnd(view: DataView): boolean {
  let at = 2;
  // Skips the headers, because a small preview inside them has an end marker of its own.
  while (at + 4 <= view.byteLength && view.getUint8(at) === 0xff && view.getUint8(at + 1) !== 0xda) {
    at += view.getUint8(at + 1) === 0xff ? 1 : 2 + view.getUint16(at + 2);
  }
  for (; at + 2 <= view.byteLength; at++) if (view.getUint16(at) === 0xffd9) return true;
  return false;
}

function hasPngEnd(view: DataView): boolean {
  for (let at = 8; at + 12 <= view.byteLength; at += 12 + view.getUint32(at)) {
    if (view.getUint32(at + 4) === 0x49454e44) return true;
  }
  return false;
}
