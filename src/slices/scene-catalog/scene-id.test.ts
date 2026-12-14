import { describe, expect, it } from 'vitest';
import { InvalidSceneId, SceneId } from './scene-id.values.ts';

describe('SceneId', () => {
	it.each(['title', 'two-col', 'panning-board--dense', 'a1', '3d-plot'])('%s 는 받는다', (raw) => {
		const id = SceneId.parse(raw);
		expect(id).toBeInstanceOf(SceneId);
		if (id instanceof SceneId) expect(id.text).toBe(raw);
	});

	it.each(['', 'Title', 'two col', '제목', '-x', 'x-', 'a--', '--a', 'a---b', 'a--b--c', 'a_b'])(
		'%j 는 거절한다',
		(raw) => {
			expect(SceneId.parse(raw)).toBeInstanceOf(InvalidSceneId);
		}
	);

	it('같은 글자의 id 는 같고 정렬은 글자 차례를 따른다', () => {
		const a = SceneId.parse('alpha');
		const b = SceneId.parse('alpha');
		const c = SceneId.parse('beta');
		if (!(a instanceof SceneId && b instanceof SceneId && c instanceof SceneId)) throw new Error('parse 실패');
		expect(a.equals(b)).toBe(true);
		expect(a.equals(c)).toBe(false);
		expect(a.compareTo(c)).toBeLessThan(0);
		expect(c.compareTo(a)).toBeGreaterThan(0);
		expect(a.compareTo(b)).toBe(0);
	});
});
