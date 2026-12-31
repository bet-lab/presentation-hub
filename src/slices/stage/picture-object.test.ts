/** 올리기·진행도·건너뛰기 중인 무대가 다른 그림의 물체로 답하지 않는지 본다. */
import { expect, it } from 'vitest';
import { deckBoot, deckMessage, deferred, flush, GEN, start } from './deck-player-harness.client.ts';
import type { PlayerOptions } from './player.client.ts';
import { createPictureSearch } from './picture-object.client.ts';
import { removePlaced } from './place.client.ts';

const load = {
	type: 'load', seq: 1, scene: { id: 'a', js: GEN + '/scenes/a.js', css: [] },
	input: { progress: 0, time: 0, props: { title: '제목' }, phase: 'active', mode: 'edit', seed: 0, canvas: { width: 1280, height: 720 } }
};
const look = { type: 'picture-find', scene: 'a', progress: 0, serial: 7, w: 1280, h: 720, x: 30, y: 10 };
const theme = { type: 'picture-find', stop: 0, serial: 8, w: 1280, h: 800, x: 30, y: 10 };

/** 실제 준비된 장면과 문서 안의 점을 담아 돌려준다. 캔버스 채비가 늦으면 그림을 다시 확인한다. */
function objects(wait?: Promise<void>): NonNullable<PlayerOptions['objects']> {
	return {
		pictures: createPictureSearch,
		check: () => {},
		stand: () => ({ arrived: () => {}, close: () => {} }),
		answer: async (current) => {
			await wait;
			const spot = current();
			if (!spot) return null;
			const { on, x, y } = spot;
			return {
				name: on.segment.placed.frame.target.textContent ?? '', id: null, data: { progress: String(on.segment.input.progress.value) },
				code: null, named: true, from: '/title', rect: { x, y, w: 10, h: 10 }
			};
		}
	};
}

it('장면을 올리거나 갱신하는 동안과 장면·진행도·크기가 다르면 답하지 않고, 끝난 뒤에는 여백을 더한 점을 묻는다', async () => {
	const h = start({ objects: objects() });
	h.send(load);
	h.send(look);
	await flush();
	h.send({ ...look, scene: 'b' });
	h.send({ ...look, h: 800 });
	h.send({ ...look, progress: 1 });
	h.send(theme);
	h.send(look);
	await flush();
	const progress = { type: 'progress', scene: 'a', seq: 1, revision: 1, progress: 0.25 };
	h.send(progress);
	h.send(look);
	h.send({ ...look, progress: 0.25 });
	await flush();
	h.send({ ...look, serial: 9, progress: 0.25 });
	await flush();
	expect(h.replies).toEqual([
		{ type: 'mounted', seq: 1, scene: 'a' },
		expect.objectContaining({ type: 'picture-found', serial: 7, scene: 'a', progress: 0,
			object: expect.objectContaining({ name: 'a:제목', rect: { x: 30, y: 50, w: 10, h: 10 } }) }),
		{ type: 'updated', seq: 1, scene: 'a', revision: 1 },
		expect.objectContaining({ type: 'picture-found', serial: 9, scene: 'a', progress: 0.25,
			object: expect.objectContaining({ data: { progress: '0.25' } }) })
	]);
});

it('같은 장면과 진행도로 되돌아와도 갱신 전이나 다시 올리기 전에 묻던 물체는 버린다', async () => {
	const slow = deferred<void>();
	const h = start({ objects: objects(slow.promise) });
	h.send(load);
	await flush();
	h.send(look);
	h.send({ type: 'progress', seq: 1, scene: 'a', revision: 1, progress: 0 });
	await flush();
	h.send({ ...look, serial: 8 });
	h.send({ ...load, seq: 2 });
	await flush();
	h.send({ ...look, serial: 9 });
	slow.resolve();
	await flush();
	expect(h.replies).toHaveLength(4);
	expect(h.replies.at(-1)).toMatchObject({ type: 'picture-found', serial: 9, object: { name: 'a:제목' } });
});

it('테마 캡처는 준비가 끝난 현재 정지 자리만 답하고 이동 전의 물음은 버린다', async () => {
	const slow = deferred<void>();
	const h = start({ boot: deckBoot('capture'), objects: objects(slow.promise) });
	h.begin(null);
	h.send(theme);
	await h.deck.ready();
	h.send({ ...theme, serial: 9 });
	await h.deck.seek(1);
	await h.deck.ready();
	h.send(theme);
	h.send({ ...theme, stop: 1, scene: 'b' });
	h.send({ ...theme, stop: 1, progress: 1 });
	h.send({ ...theme, stop: 1, serial: 10 });
	h.send(deckMessage(10));
	h.send(load);
	slow.resolve();
	await flush();
	expect(h.replies).toEqual([expect.objectContaining({
		type: 'picture-found', serial: 10, stop: 1, scene: 'a', progress: 0.5,
		object: expect.objectContaining({ name: 'a:하나' })
	})]);
});

it('조회 기능이 없는 구운 캡처와 독립 발표는 부모의 물음에 답하지 않는다', async () => {
	for (const options of [{ boot: deckBoot('capture') }, { boot: deckBoot('present'), objects: objects() }]) {
		const h = start(options);
		h.begin(null);
		await h.deck.ready();
		h.send(theme);
		await flush();
		expect(h.replies).toEqual([]);
	}
});

it('영역은 같은 그림인지 확인만 하고 느린 물체 판별을 기다리지 않는다', async () => {
	const slow = deferred<void>();
	const h = start({ objects: objects(slow.promise) });
	h.send(load);
	await flush();
	h.send({ ...look, choice: 'area' });
	await flush();
	expect(h.replies.at(-1)).toMatchObject({ type: 'picture-found', serial: look.serial, object: null });
	slow.resolve();
});

it('캔버스 채비는 무대에 올린 모듈과 입력을 그대로 쓰며 갱신 뒤에는 숨긴 틀도 같은 진행도에 맞춘다', async () => {
	const tools = objects();
	const copied: { hidden: boolean; opacity: string; text: string | null; signal: AbortSignal }[] = [];
	tools.answer = async (current) => {
		const segment = current()?.on.segment;
		const copy = segment?.copy?.();
		if (!segment || !copy) return null;
		const { signal } = segment.media;
		const { frame } = copy;
		const mounted = copy.mount(signal);
		try {
			await mounted.ready;
			await copy.update(mounted, signal);
			copied.push({
				hidden: frame.stage.hasAttribute('inert'), opacity: frame.stage.style.opacity, text: frame.target.textContent, signal
			});
		} finally {
			removePlaced({ mounted, frame, links: [] });
		}
		return null;
	};
	const h = start({ objects: tools });
	h.send(load);
	await flush();
	h.send({ type: 'progress', scene: 'a', seq: 1, revision: 1, progress: 0.25 });
	await flush();
	expect(h.mounts).toHaveLength(1);
	h.send({ ...look, progress: 0.25 });
	await flush();
	expect(h.imported).toHaveLength(1);
	expect(h.mounts).toEqual([h.mounts[0], h.mounts[0]]);
	expect(h.updates).toEqual([h.updates[0], h.updates[0]]);
	expect(copied).toMatchObject([{ hidden: true, opacity: '0', text: 'a:제목', signal: { aborted: false } }]);
	expect(h.root.textContent).toBe('a:제목');
	h.send({ type: 'progress', scene: 'a', seq: 1, revision: 2, progress: 0.5 });
	expect(copied[0].signal.aborted).toBe(true);
});

/** 같은 그리기에서 계열만 다른 두 점으로 답해 두 물음의 차이를 확인한다. */
function overlaps() {
	const tools = objects();
	const radii: (number | undefined)[] = [];
	tools.candidates = async (current, reach) => {
		radii.push(reach);
		const point = await tools.answer(current);
		return point ? [point, { ...point, name: '다른 점' }] : [];
	};
	return { tools, radii };
}

it('호버는 한 물체로 답하고 장면을 누르면 발표와 같이 겹친 물체를 찾으며 터치만 범위를 넓힌다', async () => {
	const { tools, radii } = overlaps();
	const h = start({ objects: tools });
	h.send(load);
	await flush();
	h.send(look);
	await flush();
	expect(h.replies.at(-1)).toMatchObject({ type: 'picture-found', object: { name: 'a:제목' } });
	expect(h.replies.at(-1)).not.toHaveProperty('candidates');
	for (const choice of ['point', 'touch']) {
		h.send({ ...look, choice });
		await flush();
		expect(h.replies.at(-1)).toMatchObject({ type: 'picture-found', candidates: [{ name: 'a:제목' }, { name: '다른 점' }] });
	}
	expect(radii).toEqual([undefined, 18]);
});

it('편집기에서 실제로 멈춘 구간에만 겹친 물체 목록을 답하고 새 구간으로 이동 중인 답은 버린다', async () => {
	const { tools, radii } = overlaps();
	const h = start({ objects: tools });
	const generation = GEN.slice(3);
	h.send({ type: 'preview-connect', generation, seq: 1 });
	const ready = h.replies.at(-1);
	if (!ready || typeof ready !== 'object' || !('document' in ready) || typeof ready.document !== 'string') throw new Error('문서 번호 누락');
	const base = { generation, document: ready.document, seq: 2 };
	h.send({ type: 'preview', ...base, load: 2, input: deckMessage(2), target: { segment: 's1', beat: 1 } });
	await flush();
	const query = { type: 'object-find', ...base, segment: 's1', x: 40, y: 40, serial: 4, choice: 'point' };
	h.send({ ...query, seq: 1 });
	h.send({ ...query, segment: 's2' });
	h.send(query);
	await flush();
	expect(radii).toEqual([undefined]);
	expect(h.replies.at(-1)).toMatchObject({
		type: 'object-found', ...base, serial: 4, segment: 's1', candidates: [{ name: 'a:하나' }, { name: '다른 점' }]
	});
	h.send({ ...query, serial: 5 });
	h.send({ type: 'preview', ...base, seq: 3, load: 2, target: { segment: 's1', progress: 0.25 } });
	await flush();
	expect(radii).toHaveLength(2);
	expect(h.replies).not.toContainEqual(expect.objectContaining({ type: 'object-found', serial: 5 }));
});

it('여백과 글자는 준비가 끝난 지금 정지 자리의 캡처만 재고, 캔버스가 다르거나 재는 기능이 없으면 답하지 않는다', async () => {
	const read = { guides: { margins: null, title: null, columns: null }, elements: [], picked: null };
	const asked: unknown[] = [];
	const h = start({ boot: deckBoot('capture'), objects: { ...objects(), inspect: (_on, pick) => { asked.push(pick); return read; } } });
	const inspect = { type: 'picture-inspect', stop: 0, serial: 1, w: 1280, h: 800, pick: null };
	h.begin(null);
	h.send(inspect);
	await h.deck.ready();
	h.send({ ...inspect, serial: 2, stop: 1 });
	h.send({ ...inspect, serial: 3, h: 720 });
	h.send({ ...inspect, serial: 4, pick: { at: 2 } });
	const moving = h.deck.seek(1);
	h.send({ ...inspect, serial: 5 });
	await moving;
	await h.deck.ready();
	h.send({ ...inspect, serial: 6, stop: 1 });
	expect(h.replies).toEqual([
		{ type: 'picture-inspected', serial: 4, stop: 0, ...read }, { type: 'picture-inspected', serial: 6, stop: 1, ...read }
	]);
	expect(asked).toEqual([{ at: 2 }, null]);

	for (const options of [{ boot: deckBoot('capture'), objects: objects() }, { boot: deckBoot('present'), objects: { ...objects(), inspect: () => read } }]) {
		const other = start(options);
		other.begin(null);
		await other.deck.ready();
		other.send(inspect);
		expect(other.replies).toEqual([]);
	}
});
