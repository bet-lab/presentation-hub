import { expect, it } from 'vitest';
import { abs, deckMessage, deferred, fakeScene, flush, GEN, passFrames, PLAN, start, type Input } from './deck-player-harness.client.ts';

const scene = 'free-layout';
const generation = GEN.slice(3);
const js = GEN + '/scenes/free-layout.js';
const box = { x: 5, y: 10, width: 15, height: 20, rotation: 15, appear: 0 };
const boxes = [box, { ...box, appear: 1 }];
const rect = { x: 7, y: 8, width: 25, height: 26 };

it('그린 문서와 구간에만 기하를 적용하고 실패·취소·지난 답은 확정하지 않는다', async () => {
	const updates: Input[] = [];
	const pending = deferred<void>();
	const chunk = {
		scene: { id: scene, version: 1 },
		configureMedia: () => {},
		mount: () => ({
			update(input: Input) {
				updates.push(input);
				const first: unknown = Array.isArray(input.props.boxes) ? input.props.boxes[0] : null;
				if (first && typeof first === 'object' && 'x' in first && first.x === rect.x) return pending.promise;
			},
			destroy() {}
		})
	};
	const h = start({
		chunks: { [abs(js)]: chunk, [abs(GEN + '/scenes/b.js')]: fakeScene('b') },
		expandDeck: () => ({
			...PLAN, segments: PLAN.segments.map((s, i) => i ? s : { ...s, scene, props: { boxes } })
		})
	});
	h.send({ type: 'preview-connect', generation, seq: 1 });
	const ready = h.replies.at(-1);
	if (!ready || typeof ready !== 'object' || !('document' in ready)) throw new Error('문서가 없다');
	const address = { document: ready.document, generation, load: 2, seq: 2 };
	const input = deckMessage(2, { scenes: { [scene]: { js, css: [] }, b: { js: GEN + '/scenes/b.js', css: [] } } });
	h.send({ type: 'preview', ...address, input, target: { segment: 's1', beat: 0 } });
	await passFrames(h);
	expect(h.replies.at(-1)).toMatchObject({ type: 'preview-drawn', segment: 's1', layout: { batch: 1 } });
	const template = { type: 'free-layout-tool', ...address, segment: 's1', batch: 1, serial: 1, picks: [0], grid: false, rects: [rect], handles: true, area: null, guides: [] };
	const initial = updates.length;
	for (const patch of [{ picks: [1] }, { picks: [2] }, { picks: [0, 1], rects: [rect, rect] }, { generation: 'f'.repeat(16) }, { document: 'b'.repeat(32) },
		{ load: 1 }, { seq: 3 }, { segment: 's2' }, { batch: 2 }]) h.send({ ...template, ...patch });
	expect(updates).toHaveLength(initial);
	h.send(template);
	h.send(template);
	expect(updates).toHaveLength(initial + 1);
	expect(updates.at(-1)?.props.boxes).toEqual([{ ...boxes[0], ...rect }, boxes[1]]);
	pending.reject(new Error('그리기 중단'));
	await flush();
	expect(h.replies).toHaveLength(2);
	h.send({ ...template, serial: 2, picks: [], rects: null });
	await flush();
	expect(updates.at(-1)?.props).toEqual({ boxes });
	expect(h.replies.at(-1)).toMatchObject({ type: 'free-layout-drawn', serial: 2, ...address });
	h.send({ type: 'preview-close', document: ready.document, generation, seq: 3 });
	h.send({ ...template, serial: 3 });
	await flush();
	expect(h.replies).toHaveLength(3);
});

it('여럿을 끌면 고른 상자를 저마다 옮겨 그리고, 둘러 고르는 네모는 고른 상자가 없어도 그린다', async () => {
	const updates: Input[] = [];
	const chunk = { scene: { id: scene, version: 1 }, configureMedia: () => {}, mount: () => ({ update(input: Input) { updates.push(input); }, destroy() {} }) };
	const three = [box, { ...box, x: 40 }, { ...box, x: 80 }];
	const h = start({
		chunks: { [abs(js)]: chunk, [abs(GEN + '/scenes/b.js')]: fakeScene('b') },
		expandDeck: () => ({ ...PLAN, segments: PLAN.segments.map((s, i) => i ? s : { ...s, scene, props: { boxes: three } }) })
	});
	h.send({ type: 'preview-connect', generation, seq: 1 });
	const ready = h.replies.at(-1);
	if (!ready || typeof ready !== 'object' || !('document' in ready)) throw new Error('문서가 없다');
	const address = { document: ready.document, generation, load: 2, seq: 2 };
	h.send({ type: 'preview', ...address, input: deckMessage(2, { scenes: { [scene]: { js, css: [] }, b: { js: GEN + '/scenes/b.js', css: [] } } }), target: { segment: 's1', beat: 0 } });
	await passFrames(h);
	const tool = Symbol.for('presentation-hub.free-layout-tool');
	const guide = { kind: 'line', axis: 'x', at: 90, low: 0, high: 60 };
	const template = { type: 'free-layout-tool', ...address, segment: 's1', batch: 1, grid: false, handles: false, area: null, guides: [] };
	h.send({ ...template, serial: 1, guides: [guide], picks: [2, 0], rects: [{ ...rect, x: 90 }, rect] });
	await flush();
	expect(updates.at(-1)?.props.boxes).toEqual([{ ...box, ...rect }, three[1], { ...box, ...rect, x: 90 }]);
	expect(Reflect.get(updates.at(-1)?.props ?? {}, tool)).toMatchObject({ picks: [2, 0], handles: false, guides: [guide] });
	const area = { x: 1, y: 2, width: 0, height: 30 };
	h.send({ ...template, serial: 2, picks: [], rects: null, area });
	await flush();
	expect(updates.at(-1)?.props.boxes).toEqual(three);
	expect(Reflect.get(updates.at(-1)?.props ?? {}, tool)).toMatchObject({ picks: [], area });
});
