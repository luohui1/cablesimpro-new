import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ImportDeclarationPages, type ImportRead } from './import-declaration-pages.ts';

const ROOT = '/declarations/1', SERIES = ROOT + '/series';
const SHA = 'a'.repeat(64), DIGEST = 'b'.repeat(64);
const identity = { workspace: 'workspace', upload: 'upload', sha256: SHA };
const start: ImportRead = { tool: 'structure_import_read', arguments: {
  workspace_id: identity.workspace, kind: 'upload', id: identity.upload, view: ROOT, limit: 10,
} };
const declaration = { table: 'three-core', mapping: { area_mm2: 'A' },
  series: Object.fromEntries(Array.from({ length: 15 }, (_, index) => ['field' + index, index])) };
const reply = (page: Record<string, any>, next?: ImportRead) => ({
  resource: { kind: 'upload', id: identity.upload, upload_id: identity.upload, sha256: SHA },
  source: { response_digest: DIGEST }, page, ...(next ? { next_read: structuredClone(next) } : {}),
});
const continuation = (view: string, offset: number): ImportRead => ({ tool: start.tool,
  arguments: { ...start.arguments, view, offset, expected_digest: DIGEST } });
const initial = () => reply({ view: ROOT, offset: 0, total: 3, next_offset: null, complete: false, items: [
  { path: ROOT + '/table', value: declaration.table }, { path: ROOT + '/mapping', value: declaration.mapping },
  { path: SERIES, omitted: true, type: 'dict', total_children: 15,
    children: Object.keys(declaration.series).slice(0, 12).map(key => SERIES + '/' + key) },
] });
const first = () => reply({ view: ROOT, offset: 0, total: 3, next_offset: 1, complete: false,
  items: [{ path: ROOT + '/table', value: declaration.table }] }, continuation(ROOT, 1));

test('a complete saved declaration is used without replacing any source values', () => {
  const reader = new ImportDeclarationPages(identity, start);
  assert.deepEqual(reader.nextRead, start);
  const result = reader.accept(reply({ view: ROOT, value: declaration, complete: true }));
  assert.deepEqual(result, { declaration });
  assert.throws(() => reader.accept(reply({ view: ROOT, value: declaration, complete: true })), /unsolicited/);
});

test('an omitted fifteen-field series is opened at its actual parent and read beyond the twelve advertised children', () => {
  const reader = new ImportDeclarationPages(identity, start);
  assert.deepEqual(reader.accept(initial()), { next: continuation(SERIES, 0) });
  const entries = Object.entries(declaration.series).map(([key, value]) => ({ path: SERIES + '/' + key, value }));
  assert.deepEqual(reader.accept(reply({ view: SERIES, offset: 0, total: 15, complete: false,
    items: entries.slice(0, 10), next_offset: 10 }, continuation(SERIES, 10))), { next: continuation(SERIES, 10) });
  // platform.page deliberately leaves complete=false on the final nonzero-offset page.
  const result = reader.accept(reply({ view: SERIES, offset: 10, total: 15, complete: false,
    items: entries.slice(10), next_offset: null }));
  assert.deepEqual(result, { declaration });
  assert.equal(Object.keys(result.declaration!.series).length, 15);
});

test('root continuation uses the returned next_read and retains fields from both pages', () => {
  const reader = new ImportDeclarationPages(identity, start);
  assert.deepEqual(reader.accept(first()), { next: continuation(ROOT, 1) });
  assert.deepEqual(reader.accept(reply({ view: ROOT, offset: 1, total: 3, next_offset: null, complete: false, items: [
    { path: ROOT + '/mapping', value: declaration.mapping }, { path: SERIES, value: declaration.series },
  ] })), { declaration });
});

test('nested array values and escaped JSON Pointer keys come only from their advertised paths', () => {
  const reader = new ImportDeclarationPages(identity, start), field = SERIES + '/a~1b~0c';
  const root = initial();
  root.page.items[2].total_children = 1;
  root.page.items[2].children = [field];
  reader.accept(root);
  const result = reader.accept(reply({ view: SERIES, offset: 0, total: 1, next_offset: null, complete: false,
    items: [{ path: field, omitted: true, type: 'list', total_children: 2, children: [field + '/0', field + '/1'] }] }));
  assert.deepEqual(result, { next: continuation(field, 0) });
  assert.deepEqual(reader.accept(reply({ view: field, value: [0, null], complete: true })),
    { declaration: { ...declaration, series: { 'a/b~c': [0, null] } } });
});

for (const [label, change] of [
  ['resource kind', (value: any) => { value.resource.kind = 'preview'; }],
  ['resource id', (value: any) => { value.resource.id = 'another'; }],
  ['upload id', (value: any) => { value.resource.upload_id = 'another'; }],
  ['original sha256', (value: any) => { value.resource.sha256 = 'c'.repeat(64); }],
  ['response digest', (value: any) => { value.source.response_digest = 'c'.repeat(64); }],
  ['selected view', (value: any) => { value.page.view = '/declarations/0/series'; }],
] as const) test(`an expansion rejects a changed ${label}`, () => {
  const reader = new ImportDeclarationPages(identity, start);
  reader.accept(initial());
  const response = reply({ view: SERIES, value: declaration.series, complete: true });
  change(response);
  assert.throws(() => reader.accept(response));
});

for (const [label, change] of [
  ['tool', (value: any) => { value.next_read.tool = 'another_tool'; }],
  ['workspace', (value: any) => { value.next_read.arguments.workspace_id = 'another'; }],
  ['upload', (value: any) => { value.next_read.arguments.id = 'another'; }],
  ['kind', (value: any) => { value.next_read.arguments.kind = 'preview'; }],
  ['path', (value: any) => { value.next_read.arguments.view = '/declarations/0'; }],
  ['digest', (value: any) => { value.next_read.arguments.expected_digest = 'c'.repeat(64); }],
  ['offset', (value: any) => { value.next_read.arguments.offset = 0; }],
  ['limit', (value: any) => { value.next_read.arguments.limit = 20; }],
] as const) test(`a continuation cannot change its ${label}`, () => {
  const reader = new ImportDeclarationPages(identity, start), response = first();
  change(response);
  assert.throws(() => reader.accept(response), /exact continuation/);
});

test('omitted scalar values and incomplete direct values remain unread', () => {
  for (const page of [
    { view: ROOT, omitted: true, complete: false, reason: 'too large' },
    { view: ROOT, value: declaration, complete: false },
    { view: ROOT, offset: 0, total: 1, next_offset: null, complete: false,
      items: [{ path: ROOT + '/series', omitted: true, type: 'str' }] },
  ]) assert.throws(() => new ImportDeclarationPages(identity, start).accept(reply(page)));
});

test('missing, duplicated or unrelated field paths cannot complete the declaration', () => {
  for (const change of [
    (value: any) => { value.page.items.pop(); },
    (value: any) => { value.page.items[1] = value.page.items[0]; },
    (value: any) => { value.page.items[0].path = '/declarations/0/table'; },
    (value: any) => { value.page.items[0].path = ROOT + '/series/table'; },
  ]) {
    const response = initial();
    change(response);
    assert.throws(() => new ImportDeclarationPages(identity, start).accept(response));
  }
});

test('empty, missing and non-progressing continuation pages fail without skipping fields', () => {
  for (const change of [
    (value: any) => { value.page.items = []; },
    (value: any) => { delete value.next_read; },
    (value: any) => { value.page.next_offset = 0; },
  ]) {
    const response = first();
    change(response);
    assert.throws(() => new ImportDeclarationPages(identity, start).accept(response));
  }
});

test('a twelve-child directory cannot masquerade as the complete fifteen-field series', () => {
  const reader = new ImportDeclarationPages(identity, start);
  reader.accept(initial());
  assert.throws(() => reader.accept(reply({ view: SERIES, complete: true,
    value: Object.fromEntries(Object.entries(declaration.series).slice(0, 12)) })), /every declared child/);
});
