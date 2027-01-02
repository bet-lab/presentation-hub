import { afterEach, expect, it, vi } from 'vitest';
import { recentRun, rememberPresentation } from './recent-run.client.ts';

afterEach(() => {
	vi.unstubAllGlobals();
	localStorage.clear();
});

it('구성은 덱과 작업 공간별로 기억하고 저장 전 사본에서 고른 것도 이으며 발표 이외의 문서는 기록을 바꾸지 않는다', () => {
	rememberPresentation('/decks/talk/presenter?run=short&order=first');
	rememberPresentation('/w/%ED%8C%80/decks/talk/presenter?run=long');
	rememberPresentation(null);
	expect(recentRun('talk')).toBe('short');
	rememberPresentation('/decks/talk/presenter?copy=held&run=other');
	expect(recentRun('talk')).toBe('other');
	expect(recentRun('another')).toBe('');
	expect(recentRun('talk', '팀')).toBe('long');
	rememberPresentation('/decks/talk/presenter');
	expect(recentRun('talk')).toBe('');
	expect(recentRun('talk', '팀')).toBe('long');
	rememberPresentation('/w/%ED%8C%80/decks/talk/presenter?run=');
	expect(recentRun('talk', '팀')).toBe('');
});

it('깨진 기록과 막힌 저장소에서는 발표를 막지 않고 전체로 연다', () => {
	rememberPresentation('/decks/talk/presenter?run=short');
	const key = localStorage.key(0);
	if (!key) throw new Error('발표 기록이 없다');
	for (const text of ['{', 'null', '{"run":1,"at":1}', JSON.stringify({ run: 'other', at: Date.now() + 60_000 })]) {
		localStorage.setItem(key, text);
		expect(recentRun('talk')).toBe('');
	}
	vi.stubGlobal('localStorage', { getItem() { throw new Error(); }, setItem() { throw new Error(); } });
	rememberPresentation('/decks/talk/presenter?run=short');
	expect(recentRun('talk')).toBe('');
});
