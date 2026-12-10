// Test-model reads of one actual saved declaration. Unread references never supply proposal values.
import assert from 'node:assert/strict';

export type ImportRead = { tool: string; arguments: Record<string, any> };
type Container = { type: 'dict' | 'list'; total?: number; listed: boolean; children: Map<string, string> };
const own = (value: object, key: string) => Object.hasOwn(value, key);
const encode = (key: string) => key.replace(/~/g, '~0').replace(/\//g, '~1');
const decode = (key: string) => key.replace(/~1/g, '/').replace(/~0/g, '~');

export class ImportDeclarationPages {
  private readonly root: string;
  private readonly queue: ImportRead[];
  private readonly containers = new Map<string, Container>();
  private readonly values = new Map<string, unknown>();
  private digest?: string;

  constructor(privateIdentity: { workspace: string; upload: string; sha256: string }, read: ImportRead) {
    this.identity = privateIdentity;
    assert.equal(read.tool, 'structure_import_read');
    assert.equal(read.arguments.workspace_id, privateIdentity.workspace);
    assert.equal(read.arguments.kind, 'upload');
    assert.equal(read.arguments.id, privateIdentity.upload);
    assert.equal(read.arguments.offset ?? 0, 0);
    assert.match(read.arguments.view, /^\/declarations\/\d+$/);
    this.root = read.arguments.view;
    this.queue = [structuredClone(read)];
    this.containers.set(this.root, { type: 'dict', listed: false, children: new Map() });
  }
  private readonly identity: { workspace: string; upload: string; sha256: string };

  get nextRead(): ImportRead {
    assert.ok(this.queue.length, 'the selected declaration has no unread page');
    return structuredClone(this.queue[0]);
  }

  accept(saved: Record<string, any>): { next?: ImportRead; declaration?: Record<string, any> } {
    const read = this.queue.shift();
    assert.ok(read, 'never accept an unsolicited declaration page');
    assert.equal(saved.resource?.kind, 'upload');
    assert.equal(saved.resource?.id, this.identity.upload);
    assert.equal(saved.resource?.upload_id, this.identity.upload);
    assert.equal(saved.resource?.sha256, this.identity.sha256, 'every expansion belongs to the accepted original workbook');
    assert.match(saved.source?.response_digest, /^[0-9a-f]{64}$/);
    if (this.digest) {
      assert.equal(read.arguments.expected_digest, this.digest, 'every continuation and expansion is digest-bound');
      assert.equal(saved.source.response_digest, this.digest, 'never combine different saved responses');
    } else {
      this.digest = saved.source.response_digest;
      if (read.arguments.expected_digest) assert.equal(read.arguments.expected_digest, this.digest);
    }
    const page = saved.page, view = read.arguments.view;
    assert.equal(page?.view, view, 'read only the path actually requested');
    const container = this.containers.get(view)!;
    assert.ok(container && !container.listed && !this.values.has(view));
    assert.notEqual(page.omitted, true, 'an unpageable value remains unread');
    if (own(page, 'value')) {
      assert.equal(page.complete, true, 'a direct value must be explicitly complete');
      assert.equal(read.arguments.offset ?? 0, 0);
      assert.equal(saved.next_read, undefined);
      const value = page.value;
      assert.ok(value && typeof value === 'object');
      assert.equal(Array.isArray(value), container.type === 'list');
      if (container.total !== undefined) assert.equal(Object.keys(value).length, container.total, 'read every declared child');
      this.values.set(view, structuredClone(value));
    } else {
      assert.ok(Array.isArray(page.items), 'a bounded declaration page must expose actual entries');
      assert.equal(page.offset, read.arguments.offset ?? 0);
      assert.ok(Number.isInteger(page.total) && page.total >= 0);
      if (container.total !== undefined) assert.equal(page.total, container.total, 'the container size cannot change between pages');
      container.total = page.total;
      assert.equal(container.children.size, page.offset, 'continuation pages cannot skip or repeat entries');
      assert.ok(page.items.length > 0, 'an empty incomplete page cannot advance a read');
      for (const [index, row] of page.items.entries()) {
        assert.ok(typeof row.path === 'string' && row.path.startsWith(view + '/'));
        const token = row.path.slice(view.length + 1), key = decode(token);
        assert.ok(!token.includes('/') && encode(key) === token, 'each entry is an actual direct-child JSON Pointer');
        if (container.type === 'list') assert.equal(key, String(page.offset + index));
        assert.ok(!container.children.has(key), 'a saved field cannot be supplied twice');
        container.children.set(key, row.path);
        if (row.omitted === true) {
          assert.ok(!own(row, 'value'), 'an omitted reference cannot also claim a value');
          assert.ok(row.type === 'dict' || row.type === 'list', 'an omitted scalar cannot be reconstructed');
          assert.ok(Number.isInteger(row.total_children) && row.total_children >= 0);
          this.containers.set(row.path, { type: row.type, total: row.total_children, listed: false, children: new Map() });
          // Open the advertised parent path. Its children directory may name only the first twelve fields.
          this.queue.push({ tool: read.tool, arguments: { ...read.arguments,
            view: row.path, offset: 0, expected_digest: this.digest } });
        } else {
          assert.ok(own(row, 'value'), 'an entry must supply a value or an explicit unread reference');
          this.values.set(row.path, structuredClone(row.value));
        }
      }
      const end = page.offset + page.items.length;
      assert.ok(end <= page.total);
      if (page.next_offset != null) {
        assert.equal(page.next_offset, end);
        assert.ok(end < page.total, 'a continuation must make progress within this container');
        const next = { tool: read.tool, arguments: { ...read.arguments, offset: end, expected_digest: this.digest } };
        assert.deepEqual(saved.next_read, next, 'follow the exact continuation for this upload, digest and selected path');
        this.queue.unshift(structuredClone(saved.next_read));
      } else {
        assert.equal(end, page.total, 'all entries must be present before ending pagination');
        assert.equal(saved.next_read, undefined);
        container.listed = true;
      }
      if (page.complete) assert.ok(page.offset === 0 && end === page.total && !page.items.some((row: any) => row.omitted));
    }
    if (this.queue.length) return { next: this.nextRead };
    const assemble = (path: string): any => {
      if (this.values.has(path)) return structuredClone(this.values.get(path));
      const node = this.containers.get(path);
      assert.ok(node?.listed && node.children.size === node.total, 'every omitted container must actually be read in full');
      const entries = [...node.children].map(([key, child]) => [key, assemble(child)] as const);
      return node.type === 'list' ? entries.map(([, value]) => value) : Object.fromEntries(entries);
    };
    return { declaration: assemble(this.root) };
  }
}
