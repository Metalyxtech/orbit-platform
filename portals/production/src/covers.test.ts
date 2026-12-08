import { describe, expect, it } from 'vitest';
import { adminCoversFor, COVER_ROLES } from './config';

describe('production admin cover', () => {
  it('covers no role until the company admin picks one', () => {
    expect(adminCoversFor({}, 'a', [])).toEqual([]);
    expect(adminCoversFor({}, 'a', ['engineer', 'manager', 'supervisor', 'gm'])).toEqual([]);
  });
  it('uses what the company admin chose', () => {
    expect(adminCoversFor({ adminCovers: { a: ['manager'] } }, 'a', [])).toEqual(['manager']);
    expect(adminCoversFor({ adminCovers: { b: ['manager'] } }, 'a', COVER_ROLES)).toEqual([]);
  });
});
