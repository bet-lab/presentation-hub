/** 비교 그림에서 누른 위치는 정지 그림과 같은 쪽, 실제 멈춤점, 판과 세대에만 붙는다. */
import { expect, it } from 'vitest';
import { targetLines } from './change-list.client.ts';
import type { ChangesJson, ChangeSide } from './changes.wire.ts';
import { inText, markPicture } from './review-marks.client.ts';
import { reviewStop, sameEdition, type ReviewPicture } from './review-picture.client.ts';

const side: ChangeSide = { number: 3, first: 4, count: 2, segment: { id: 'a', scene: 'title', props: {}, range: [0.25, 1], beats: [{ at: 0.75 }] } };
const next: ReviewPicture = {
	base: '', name: 'art', deck: 'test', segment: 'a', which: 'next', version: 'first', revision: 'experiment', generation: 'built',
	canvas: { w: 1280, h: 720 }, ...reviewStop(side, 2)
};
const now: ReviewPicture = {
	...next, which: 'now', revision: 'live', generation: 'other', stop: 2, beat: 1, progress: 1, at: 6, canvas: { w: 1280, h: 800 }
};
const region = { x: 10, y: 10, w: 32, h: 40 };
const one = { n: 1, region, object: { name: '제목', from: '/title' } };
const two = { n: 2, region };

it('다른 쪽에서만 다음 장면으로 넘어가도 마지막 실제 그림과 멈춤점을 고른다', () => {
	expect(reviewStop(side, 0)).toEqual({ stop: 0, beat: null, at: 4, progress: 0.25 });
	for (let shown = 1; shown <= 20; shown++) expect(reviewStop(side, shown)).toEqual({ stop: 1, beat: 0.75, at: 5, progress: 0.75 });
});

it('라이브만 누르면 메모를 시작하지 않고, 실험의 번호를 고른 뒤에만 별도 원본으로 넣는다', () => {
	expect(markPicture(now, 2, one)).toBeUndefined();
	const first = markPicture(next, 2, one);
	expect(first).toMatchObject({ marks: [one], compared: 2, beat: 0.75, stop: 1 });
	expect(markPicture(now, 0, two, first)).toBeUndefined();
	const both = markPicture(now, 2, two, first);
	expect(both).toMatchObject({ marks: [one], reference: { marks: [two], beat: 1, canvas: { w: 1280, h: 800 }, revision: 'live' } });
	if (!both) throw new Error('표시가 없습니다.');
	const lines = targetLines(both, ({ n }) => n === 1 ? '① 제목' : '② 영역만 표시');
	expect(lines[0]).toMatch(/실험 · ① 제목.*props\/title.*0\.75.*experiment/);
	expect(lines[1]).toMatch(/라이브 참고 · ② 영역만 표시.*진행도 1.*live/);
	const filter = (text: string, marks: readonly { n: number; region: typeof region }[]) => marks.filter(({ n }) => text.includes(String(n)));
	expect(inText('1', both, filter)).toEqual(first);
	expect(inText('2', both, filter)).toMatchObject({ marks: [], reference: { marks: [two] } });
	expect(inText('', both, filter)).toBeUndefined();
});

it('세대, 원본 커밋 또는 장면을 짓는 상태가 다르면 누를 수 없다', () => {
	const current: ChangesJson = {
		live: now.revision, head: next.revision, base: '', tag: '', owner: 'files', blocks: [], decks: [], outside: [], files: [], setup: [],
		built: { now: now.generation, next: next.generation }
	};
	for (const picture of [next, now]) {
		expect(sameEdition(current, picture)).toBe(true);
		expect(sameEdition(current, { ...picture, revision: 'other' })).toBe(false);
		expect(sameEdition(current, { ...picture, generation: 'changed' })).toBe(false);
		expect(sameEdition({ ...current, blocks: [{ code: 'build', message: '빌드 중' }] }, picture)).toBe(false);
	}
});

it('라이브가 같은 그림을 다시 보여 줄 때만 번호를 이어 붙이고 처음 고른 판을 유지한다', () => {
	const trial = { ...next, picture: 'b'.repeat(64) };
	const live = { ...now, picture: 'a'.repeat(64) };
	const first = markPicture(trial, 2, one);
	const both = markPicture(live, 2, two, first);
	const again = { ...live, revision: 'later' };
	const three = { n: 3, region };
	expect(markPicture(again, 2, three, both)).toMatchObject({
		picture: trial.picture, reference: { picture: live.picture, revision: live.revision, marks: [two, three] }
	});
	for (const change of [{ picture: '' }, { picture: 'c'.repeat(64) }, { generation: 'other-generation' }, { beat: 0.5 },
		{ canvas: trial.canvas }, { segment: 'another' }]) {
		expect(markPicture({ ...again, ...change }, 2, three, both)).toBeUndefined();
	}
});
