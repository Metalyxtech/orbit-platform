import { describe, expect, it } from 'vitest';
import { adminCoversFor } from '../src/config';

describe('purchase admin covers', () => {
  it('takes every acting role nobody else holds when the admin has not chosen', () => {
    expect(adminCoversFor({}, 'a1', ['store'])).toEqual(['requester', 'buyer', 'manager', 'accounts']);
    expect(adminCoversFor({}, 'a1', ['requester', 'buyer', 'store', 'manager', 'accounts'])).toEqual([]);
  });
  it('keeps what the company admin chose, even an empty list', () => {
    expect(adminCoversFor({ covers: { a1: ['manager'] } }, 'a1', [])).toEqual(['manager']);
    expect(adminCoversFor({ covers: { a1: [] } }, 'a1', [])).toEqual([]);
  });
});
