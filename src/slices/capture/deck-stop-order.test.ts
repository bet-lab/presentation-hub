import { describe, expect, it } from 'vitest';
import { drawInOrder, type DeckStopJson, type DrawAttempt } from './deck-stop-order.server.ts';

const drew = (at: number): DeckStopJson => ({ at, ok: true, findings: [], missing: [] });

/**
 * 진짜 문서처럼 자리를 차례로 그린다. stuck 은 가면 준비되지 않는 자리다. shut 은 여는 단계에서 늘 실패하는 문서의 차례다. 문서는 늘
 * 자리 0 에서 열리므로 그 실패는 자리 0 으로 온다
 */
async function order(documents: number[][], o: { stuck?: number[]; shut?: number[]; box?: number[] }) {
	const asked: [number, number[]][] = [];
	const results = await drawInOrder(documents, async (document, indices): Promise<DrawAttempt> => {
		asked.push([document, [...indices]]);
		if (o.shut?.includes(document)) return { drawn: [], failure: { stop: 0, message: '열지 못했다' } };
		const drawn: DeckStopJson[] = [];
		for (const at of indices) {
			if (o.stuck?.includes(at)) return { drawn, failure: { stop: at, message: '준비되지 않았다' } };
			drawn.push(o.box?.includes(at) ? { at, ok: true, findings: [], missing: [], unmigrated: '상자' } : drew(at));
		}
		return { drawn, failure: null };
	});
	return { asked, seen: results.map((stop) => [stop.at, stop.ok]) };
}

describe('덱 검사가 그리는 차례', () => {
	it('첫째 구간의 도착이 준비되지 않으면 그 도착만 실패로 적고 다음 문서로 간다', async () => {
		const { asked, seen } = await order([[0, 1, 2], [3], [4]], { shut: [0] });
		expect(seen).toEqual([[0, false], [3, true], [4, true]]);
		expect(asked).toEqual([[0, [0, 1, 2]], [0, [1, 2]], [1, [3]], [2, [4]]]);
	});

	it('둘째 구간은 여는 단계에서 실패해도 그 구간의 도착만 실패로 적는다', async () => {
		const { seen } = await order([[0], [1, 2, 3], [4]], { shut: [1] });
		expect(seen).toEqual([[0, true], [1, false], [4, true]]);
	});

	it('가서 실패한 자리 뒤는 새 문서로 이어 그린다', async () => {
		const { asked, seen } = await order([[0], [1], [2, 3, 4], [5]], { stuck: [2] });
		expect(seen).toEqual([[0, true], [1, true], [2, false], [3, true], [4, true], [5, true]]);
		expect(asked[3]).toEqual([2, [3, 4]]);
	});

	it('한 문서에서 세 자리가 잇달아 실패하면 그 문서만 끝낸다', async () => {
		expect((await order([[0, 1, 2, 3], [4]], { stuck: [0, 1, 2] })).seen).toEqual([[0, false], [1, false], [2, false], [4, true]]);
		// 사이에 그린 자리가 있으면 다시 센다
		const { seen } = await order([[0, 1, 2, 3, 4]], { stuck: [0, 1, 3] });
		expect(seen).toEqual([[0, false], [1, false], [2, true], [3, false], [4, true]]);
	});

	it('문서 셋이 잇달아 한 자리도 그리지 못하면 전체를 멈춘다', async () => {
		const { asked, seen } = await order([[0], [1], [2], [3]], { stuck: [0, 1, 2] });
		expect(seen).toEqual([[0, false], [1, false], [2, false]]);
		expect(asked.map(([document]) => document)).toEqual([0, 1, 2]);
		expect((await order([[0], [1], [2], [3], [4], [5]], { stuck: [0, 1, 3, 4] })).seen).toHaveLength(6);
	});

	it('안내 상자로 그린 자리는 실패로 세지 않는다', async () => {
		const { seen } = await order([[0], [1], [2], [3], [4], [5]], { stuck: [0, 1, 3, 4], box: [2] });
		expect(seen).toHaveLength(6);
	});
});
