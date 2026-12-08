import { describe, expect, it } from 'vitest';
import { adminCoversFor } from '../src/config';

describe('purchase admin covers', () => {
  it('puts an admin on no role until the company admin picks one', () => {
    expect(adminCoversFor({}, 'a1', ['store'])).toEqual([]);
    expect(adminCoversFor({}, 'a1', [])).toEqual([]);
  });
  it('keeps what the company admin chose, even an empty list', () => {
    expect(adminCoversFor({ covers: { a1: ['manager'] } }, 'a1', [])).toEqual(['manager']);
    expect(adminCoversFor({ covers: { a1: [] } }, 'a1', [])).toEqual([]);
  });
});
