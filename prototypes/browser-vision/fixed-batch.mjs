/* global Buffer */
/**
 * LiteRT.js cannot run a model whose batch size is left open. This returns a copy of a .tflite file with
 * the open size (-1) in tensor shapes set to 1. The weights and calculations are untouched.
 * Field numbers: https://github.com/google-ai-edge/LiteRT/blob/main/tflite/converter/schema/schema.fbs
 */
export function withFixedBatch(model) {
  const copy = Buffer.from(model);
  const follow = (at) => at + copy.readUInt32LE(at);
  /** Where a table's field points, or 0 if the field is missing. */
  const field = (table, number) => {
    const layout = table - copy.readInt32LE(table);
    const slot = 4 + number * 2;
    const offset = slot < copy.readUInt16LE(layout) ? copy.readUInt16LE(layout + slot) : 0;
    return offset && follow(table + offset);
  };
  const entries = (vector) => (vector ? Array.from({ length: copy.readUInt32LE(vector) }, (_, i) => vector + 4 + i * 4) : []);
  for (const graph of entries(field(follow(0), 2)).map(follow)) {
    for (const tensor of entries(field(graph, 0)).map(follow)) {
      for (const size of entries(field(tensor, 7))) if (copy.readInt32LE(size) === -1) copy.writeInt32LE(1, size);
    }
  }
  return copy;
}
