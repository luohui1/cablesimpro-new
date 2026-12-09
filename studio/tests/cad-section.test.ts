import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferGeometry, ExtrudeGeometry, Matrix4, Path, PlaneGeometry, Shape } from 'three';
import { cadSection } from '../ui/components/cad-section.ts';

function signedArea(geometry: BufferGeometry) {
  const p = geometry.attributes.position;
  let sum = 0;
  for (let i = 0; i < p.count; i += 3) {
    sum += ((p.getX(i + 1) - p.getX(i)) * (p.getY(i + 2) - p.getY(i))
      - (p.getY(i + 1) - p.getY(i)) * (p.getX(i + 2) - p.getX(i))) / 2;
  }
  return sum;
}

test('a display cut on an instanced sleeve closes the section and preserves its hole', () => {
  const shape = new Shape();
  shape.absarc(0, 0, 5, 0, Math.PI * 2, false);
  const hole = new Path();
  hole.absarc(0, 0, 2, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const input = new ExtrudeGeometry(shape, { depth: 4, bevelEnabled: false, curveSegments: 24 });
  input.setIndex(Array.from({ length: input.attributes.position.count }, (_, i) => i));
  const original = input.attributes.position.array.slice();
  const cap = cadSection(input, new Matrix4().makeTranslation(17, -20, 5), 7);
  assert.equal(cap.open, false);
  assert.ok(cap.geometry);
  assert.ok(Math.abs(signedArea(cap.geometry) - Math.PI * (25 - 4)) < .25);
  const points = cap.geometry.attributes.position;
  for (let i = 0; i < points.count; i++) assert.equal(points.getZ(i), 7);
  assert.deepEqual(input.attributes.position.array, original);
});

test('an open profile does not get a guessed closed face', () => {
  const input = new PlaneGeometry(4, 4).rotateX(Math.PI / 2);
  assert.deepEqual(cadSection(input, new Matrix4(), 0), { geometry: null, open: true });
  assert.deepEqual(cadSection(input, new Matrix4(), 5), { geometry: null, open: false });
});
