import { describe, expect, test } from 'vitest';
import { sceneMatches } from './scene-search.client.ts';

const scenes = [
	{ id: 'two-column', name: '두 단' },
	{ id: 'chart--dense', name: '촘촘한 차트' },
	{ id: 'metric-cards', name: '지표 카드' }
];
const found = (query: string) => scenes.filter(sceneMatches(query)).map((scene) => scene.id);

describe('장면 찾기', () => {
	test('이름이나 id 의 한 토막으로 찾고, 대소문자를 가리지 않는다', () => {
		expect(found('차트')).toEqual(['chart--dense']);
		expect(found('CARDS')).toEqual(['metric-cards']);
	});

	test('빈칸으로 나눈 낱말이 모두 있으면 차례가 달라도, 이름과 id 에 나뉘어 있어도 찾는다', () => {
		expect(found('차트 촘촘')).toEqual(['chart--dense']);
		expect(found('column two')).toEqual(['two-column']);
		expect(found('지표 metric')).toEqual(['metric-cards']);
		expect(found('지표 차트')).toEqual([]);
	});

	test('비었거나 빈칸뿐이면 모두 맞는다', () => {
		expect(found('')).toHaveLength(3);
		expect(found('  ')).toHaveLength(3);
	});

	test('자모로 풀린 한글도 같은 글로 본다', () => {
		expect(found('차트'.normalize('NFD'))).toEqual(['chart--dense']);
		expect([{ id: 'a', name: '표지'.normalize('NFD') }].filter(sceneMatches('표지'))).toHaveLength(1);
	});
});
