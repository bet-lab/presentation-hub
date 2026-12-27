/** 브라우저가 파일을 보내지 않고 확인한 양쪽의 슬라이드만 고른다. */
import { expect, it } from 'vitest';
import { slideResolution } from './merged-deck.wire.ts';
import { browserCommand } from './browser-experiment.wire.ts';

const deck = (...titles: string[]) => JSON.stringify({ id: 'talk', segments: titles.map((title, index) => ({ id: String(index), title })) });
const sides = { base: deck('a', 'b', 'c', 'd'), ours: deck('A', 'B', 'c', 'D'), theirs: deck('X', 'b', 'C', 'Y') };

it('한쪽만 고친 장은 모두 살리고 두 쪽이 고친 장은 그 장마다 고른다', () => {
	const plan = slideResolution(sides);
	expect(plan?.summary).toEqual({ both: [1, 4], experiment: [2], live: [3] });
	expect(JSON.parse(plan?.combine(['ours', 'theirs']) ?? 'null')).toEqual(JSON.parse(deck('A', 'B', 'C', 'Y')));
	expect(plan?.combine(['ours'])).toBeNull();
	expect(plan?.combine(['ours', 'theirs', 'ours'])).toBeNull();
});

it('장 수나 순서, 덱 설정이 다르거나 연결된 장이 있으면 장별 결정을 거절한다', () => {
	const source = JSON.parse(sides.ours);
	for (const ours of [deck('x'), JSON.stringify({ ...source, theme: 'new' }), JSON.stringify({ ...source, segments: [...source.segments].reverse() }),
		sides.ours.replace('"title"', '"part": "linked", "title"'), sides.ours.replace('"title"', '"takes":[{"id":"one","pair":"other"}],"title"')]) {
		expect(slideResolution({ ...sides, ours })).toBeNull();
	}
});

it('브라우저에서는 한 장마다 실험 또는 라이브만 지정할 수 있다', () => {
	const command = { action: 'resolve', name: 'trial', item: '1'.repeat(64), choice: ['ours', 'theirs'] };
	expect(browserCommand(JSON.stringify(command))).toEqual(command);
	expect(browserCommand(JSON.stringify({ ...command, choice: ['current'] }))).toBeNull();
});
