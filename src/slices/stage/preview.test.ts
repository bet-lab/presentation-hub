// 편집기 전용 프레임도 일반 덱과 같은 무대, 불러오기, 준비됨을 거친다.
import { describe, expect, it } from 'vitest';
import { deckMessage, GEN, lastInput, passFrames, PLAN, start, type Harness } from './deck-player-harness.client.ts';

const generation = GEN.slice(3);

/** 연결에서 받은 문서만 새 덱을 올릴 수 있다. */
function connect(h: Harness, seq: number): string {
	h.send({ type: 'preview-connect', generation, seq });
	const ready = h.replies.at(-1);
	expect(ready).toMatchObject({ type: 'preview-ready', seq, generation });
	if (!ready || typeof ready !== 'object' || !('document' in ready) || typeof ready.document !== 'string') throw new Error('문서 번호 누락');
	return ready.document;
}

describe('편집 중인 덱', () => {
	it('보간 시각에 멈추고, 늦은 그리기와 같은 창의 지난 덱·문서를 흘려보낸다', async () => {
		const h = start({ heldFrames: true });
		const initial = { type: 'preview', document: connect(h, 1), generation, load: 2 };
		h.send({ ...initial, seq: 2, input: deckMessage(2), target: { segment: 's1', beat: 1 } });
		await passFrames(h);
		expect(h.replies.at(-1)).toMatchObject({ type: 'preview-drawn', seq: 2, at: 1, progress: 0.5, time: 0.8 });
		const message = { ...initial, seq: 3, target: { segment: 's1', progress: 0.1 } };
		h.send(message);
		h.send({ ...message, seq: 4, target: { segment: 's1', progress: 0.25 } });
		h.send(message);
		for (const patch of [{ load: 1 }, { document: '0'.repeat(32) }, { generation: 'a'.repeat(16) }]) h.send({ ...message, seq: 9, ...patch });
		await passFrames(h);
		expect(h.replies).toHaveLength(3);
		expect(lastInput(h, 'a')).toMatchObject({ progress: 0.25, time: 0.4, mode: 'edit' });
		expect(h.replies.at(-1)).toMatchObject({ type: 'preview-drawn', seq: 4, time: 0.4, progress: 0.25 });
		expect(h.mounts).toHaveLength(2);
		const next = connect(h, 5);
		expect(next).not.toBe(initial.document);
		h.send({ ...message, seq: 9, load: 9, input: deckMessage(9) });
		await passFrames(h);
		expect(h.root.childElementCount).toBe(0);
		expect(h.replies).toHaveLength(4);
	});

	it('구간 끝은 0.6이고 중간에 멈춤점이 없어도 진행도를 그대로 넘긴다', async () => {
		const h = start({ expandDeck: () => ({
			...PLAN, segments: PLAN.segments.map((s) => ({ ...s, range: [0, 0.6] })), stops: PLAN.stops.slice(0, 1)
		}) });
		const base = { type: 'preview', document: connect(h, 1), generation, load: 2 };
		h.send({ ...base, seq: 2, input: deckMessage(2), target: { segment: 's1', progress: 0.61 } });
		expect(h.replies.at(-1)).toMatchObject({ type: 'preview-failed', seq: 2 });
		h.send({ ...base, seq: 3, target: { segment: 's1', progress: 0.6 } });
		await passFrames(h);
		expect(lastInput(h, 'a')).toMatchObject({ progress: 0.6, time: 0 });
		expect(h.replies.at(-1)).toMatchObject({ type: 'preview-drawn', seq: 3, progress: 0.6 });
	});

	it('이전 판을 옮기는 사이 그리기가 실패해도 옮긴 값을 보내고, 새로 연결하면 보내지 않는다', async () => {
		const h = start();
		const document = connect(h, 1);
		const base = { type: 'preview', document, generation, load: 2 };
		h.send({ ...base, seq: 2, input: deckMessage(2), target: { segment: 's1', beat: 1 } });
		await passFrames(h);
		const migrate = { type: 'preview-migrate', document, load: 2, ids: ['s1', 's2'] };
		h.send({ ...migrate, seq: 1 });
		h.send({ ...base, seq: 3, target: { segment: 'gone', beat: 0 } });
		expect(h.replies.at(-1)).toMatchObject({ type: 'preview-failed', seq: 3 });
		await passFrames(h);
		expect(h.replies.at(-1)).toEqual({
			type: 'preview-migrated', document, load: 2, seq: 1,
			rows: [{ id: 's1', props: { title: '하나' }, sceneVersion: 1 }, { id: 's2', props: { title: '둘' }, sceneVersion: 1 }]
		});
		h.send({ ...migrate, seq: 2 });
		connect(h, 4);
		await passFrames(h);
		expect(h.replies.at(-1)).toMatchObject({ type: 'preview-migrated', seq: 2, rows: null });
	});
});
