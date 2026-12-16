import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createViewState, type ViewGo } from './view-state.svelte.ts';

// SvelteKit 의 page 대신 주소 둘(그려진 주소, 얕은 이동의 목적지)만 가진 대역을 건다
const page = vi.hoisted(() => {
	const stand: { url: URL; shallow: { url: URL } | null } = { url: new URL('http://hub.test/scenes'), shallow: null };
	return stand;
});
vi.mock('$app/state', () => ({ page }));

/** 받은 이동을 적는 이동 함수 */
const recorder = (): { go: ViewGo; moves: Parameters<ViewGo>[] } => {
	const moves: Parameters<ViewGo>[] = [];
	return {
		moves,
		go: async (search, options) => {
			moves.push([search, options]);
		}
	};
};

beforeEach(() => {
	page.url = new URL('http://hub.test/scenes');
	page.shallow = null;
});

describe('보기 상태', () => {
	it('얕은 이동이 없으면 그려진 주소의 ? 뒤를 읽는다', () => {
		page.url = new URL('http://hub.test/scenes?scene=title&view=grid');
		const view = createViewState(recorder().go);
		expect(view.get('scene')).toBe('title');
		expect(view.get('view')).toBe('grid');
		expect(view.get('sort')).toBeNull();
	});

	it('얕은 이동 뒤에는 그려진 주소가 아니라 그 목적지의 ? 뒤를 읽는다', () => {
		page.url = new URL('http://hub.test/scenes?scene=title');
		page.shallow = { url: new URL('http://hub.test/scenes?scene=sample-card') };
		expect(createViewState(recorder().go).get('scene')).toBe('sample-card');
	});

	it('바꾸면 지금 물음에서 그 이름만 바꾼 물음으로, 기록을 쌓지 않고 스크롤과 초점을 두는 이동을 부른다', async () => {
		page.url = new URL('http://hub.test/scenes?view=grid&scene=title');
		const { go, moves } = recorder();
		const view = createViewState(go);
		await view.set('scene', 'sample-card', { shallow: true });
		await view.set('scene', null);
		expect(moves).toEqual([
			['?view=grid&scene=sample-card', { replace: true, reset: false, shallow: true }],
			['?view=grid', { replace: true, reset: false, shallow: false }]
		]);
	});

	it('얕은 이동 뒤에 바꾸면 그 목적지의 물음에서 바꾼다', async () => {
		page.url = new URL('http://hub.test/scenes?scene=title');
		page.shallow = { url: new URL('http://hub.test/scenes?scene=sample-card&view=grid') };
		const { go, moves } = recorder();
		await createViewState(go).set('view', 'list', { shallow: true });
		expect(moves).toEqual([['?scene=sample-card&view=list', { replace: true, reset: false, shallow: true }]]);
	});
});
