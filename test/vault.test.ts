import { BillfoldUsageError } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { createVault } from '../src/vault';
import { KEY } from './mock';

const NEWER = { id: 'two', key: Buffer.alloc(32, 2).toString('base64') };
const TEXT = `secret ${String.fromCodePoint(0x1f4d2)}`;

describe('createVault', () => {
  it('opens what it closed, and never closes a text to the same bytes', () => {
    const vault = createVault([KEY]);
    const closed = vault.close(TEXT, 'row 1');
    expect(closed).toMatch(/^1\.one\.[\w-]+\.[\w-]+$/u);
    expect(vault.open(closed, 'row 1')).toBe(TEXT);
    expect(vault.close(TEXT, 'row 1')).not.toBe(closed);
  });

  it('closes with the newest key, and opens with an older one', () => {
    const old = createVault([KEY]).close(TEXT, 'row 1');
    const vault = createVault([NEWER, KEY]);
    expect(vault.open(old, 'row 1')).toBe(TEXT);
    expect(vault.close(TEXT, 'row 1')).toMatch(/^1\.two\./u);
  });

  it('says which key is missing', () => {
    const closed = createVault([KEY]).close(TEXT, 'row 1');
    const run = () => createVault([NEWER]).open(closed, 'row 1');
    expect(run).toThrow(BillfoldUsageError);
    expect(run).toThrow(/"one"/u);
  });

  it.each([
    ['moved to another row', 'row 2', (closed: string) => closed],
    ['changed', 'row 1', (closed: string) => closed.replace(/.{4}$/u, 'AAAA')],
    ['cut', 'row 1', (closed: string) => closed.replace(/\.[^.]+$/u, '.AAAA')],
    ['of another layout', 'row 1', (closed: string) => `2${closed.slice(1)}`],
  ])('does not open a text that was %s', (_name, place, change) => {
    const vault = createVault([KEY]);
    const closed = change(vault.close(TEXT, 'row 1'));
    expect(() => vault.open(closed, place)).toThrow();
  });
});
