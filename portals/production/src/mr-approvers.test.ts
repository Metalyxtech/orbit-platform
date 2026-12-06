import { describe, expect, it } from 'vitest';
import { mrApproversOf } from './config';

describe('material request approvers', () => {
  it('defaults to engineer, then manager', () => expect(mrApproversOf({})).toEqual(['engineer', 'manager']));
  it('keeps the chosen order', () => expect(mrApproversOf({ mrApprovers: ['manager', 'engineer'] })).toEqual(['manager', 'engineer']));
  it('allows none (straight to Purchase)', () => expect(mrApproversOf({ mrApprovers: [] })).toEqual([]));
  it('drops repeats and unknown roles', () => expect(mrApproversOf({ mrApprovers: ['manager', 'manager', 'gm' as never] })).toEqual(['manager']));
});
