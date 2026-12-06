import { describe, expect, it } from 'vitest';
import { turnOf } from './role-steps';

describe('approval boxes: whose turn', () => {
  it('starts at the first box', () => expect(turnOf(['manager', 'gm'], 0)).toBe('manager'));
  it('moves on as boxes sign', () => expect(turnOf(['engineer', 'manager'], 1)).toBe('manager'));
  it('stays on the last box when the list got shorter', () => expect(turnOf(['manager'], 3)).toBe('manager'));
  it('has nobody with no boxes', () => expect(turnOf([], 0)).toBeNull());
});
