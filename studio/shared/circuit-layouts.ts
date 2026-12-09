// Only template pairs whose geometry and balanced three-core methods Studio already supports.
const pairs = [
  ['three_core_buried_single', 'three_core_buried_double'],
  ['three_core_ducts_single', 'three_core_ducts_double'],
] as const;

export function circuitPair(layout: string) {
  return pairs.find(pair => pair.some(member => member === layout));
}
