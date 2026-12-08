import { describe, expect, it } from 'vitest';
import { adminCoversFor } from './config';

describe('quality admin cover', () => {
  it('covers no role until the company admin picks one', () => {
    expect(adminCoversFor({}, 'a', ['inspector'])).toEqual([]);
    expect(adminCoversFor({}, 'a', [])).toEqual([]);
  });
  it('uses what the company admin chose, even an empty choice', () => {
    expect(adminCoversFor({ adminCovers: { a: [] } }, 'a', [])).toEqual([]);
    expect(adminCoversFor({ adminCovers: { a: ['inspector'] } }, 'a', ['inspector', 'manager'])).toEqual(['inspector']);
  });
});
