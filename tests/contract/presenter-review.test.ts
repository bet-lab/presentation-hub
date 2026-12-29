import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, expectTypeOf, it } from 'vitest';
import { readDeckShape } from '../../src/slices/deck-editing/index.server.ts';
import type { PresenterViewOptions } from '../../src/slices/presenter-view/index.ts';
import { readAnswer, selectedBody } from '../../src/slices/presenter-view/mark-request.wire.ts';
import { validateRequest } from '../../src/slices/requests/index.ts';
import { requestPins } from '../../src/slices/stage/index.ts';
import { pictureReply, type FoundObject } from '../../src/slices/stage/object.wire.ts';

it('발표자 보기에서 고른 카드의 물체는 요청 검사를 거쳐도 원문·코드와 값이 같아야 접수로 읽는다', async () => {
	const deck = 'nine-stops';
	const source = await readFile(join(import.meta.dirname, 'decks/accept/nine-stops.json'), 'utf8');
	const shape = readDeckShape(source, { id: deck });
	if (!shape.ok) throw new Error(JSON.stringify(shape.errors));
	const target = { at: 2, segment: 0, beat: 2, segmentId: 'river-a', progress: 0.4 };
	const item = { target, deck, memo: '이름을 키워 주세요.', id: '1'.repeat(32), workspace: 'draft', revision: 'v', baked: false };
	const code = { file: 'scenes/map-pan/index.ts', line: 8, nth: 1, of: 2, by: [{ file: 'scenes/map-pan/label.ts', line: 19 }] };
	const object = { name: '글', id: 'title', data: { text: '강 하구' }, from: '/title', code };
	const found: FoundObject = { ...object, named: true, rect: { x: -1.1, y: 20.4, w: 121, h: 30 } };
	const asked = { serial: 7, stop: 2, progress: 0.4 };
	const reply = pictureReply(7, 2, 'map-pan', 0.4, found, [found, found, { ...found, id: 'other' }]);
	const { canvas } = shape.deck;
	const picks = requestPins.objects(canvas, reply, asked);
	if (!picks) throw new Error('물체를 찾지 못했다.');
	expect(picks).toHaveLength(2);
	expect(picks[0]).toEqual({ region: { x: 0, y: 20, w: 120, h: 31 }, object });
	expect(requestPins.objectCaption(object)).toContain('강 하구');
	expect(requestPins.objects(canvas, pictureReply(7, 2, 'map-pan', 0.4, null), asked)).toEqual([]);
	for (const patch of [{ stop: 0 }, { progress: 0.5 }, { serial: 8 }]) {
		expect(requestPins.objects(canvas, reply, { ...asked, ...patch })).toBeNull();
	}
	const pin = { n: 1, ...picks[0] };
	const body = selectedBody(item, [pin], canvas);
	if (!body) throw new Error('요청을 만들지 못했다.');
	expect(body).toEqual({ deck, target: { segment: 'river-a', beat: 0.4, marks: [pin] }, text: item.memo });
	const id = '9cb8e38c-af72-48f9-8b24-062821914c20';
	const checked = validateRequest('draft', 'decks/nine-stops/requests/' + id + '.json', {
		id, at: '2026-12-29T03:00:00Z', status: 'open', text: body.text, target: body.target
	}, { workspace: 'draft', decks: [shape.deck], scenes: [], items: [], sets: [], themes: [] });
	if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
	expect(readAnswer(checked.value, target, body)).toEqual({ id, status: 'open', reply: null });
	for (const patch of [{ from: '/other' }, { code: { ...code, line: 9 } }, { data: { text: '다른 제목' } }]) {
		const marks = [{ ...pin, object: { ...object, ...patch } }];
		expect(readAnswer({ ...checked.value, target: { ...body.target, marks } }, target, body)).toBeNull();
	}
	for (const patch of [{ extra: item.memo }, { name: ' ' }, { code: { ...code, nth: 3 } }, { code: { ...code, by: [{ file: 'x', line: 0 }] } }]) {
		expect(selectedBody(item, [{ ...pin, object: { ...object, ...patch } }], canvas)).toBeNull();
	}
});

it('발표자 보기에 배선한 무대의 번호와 영역은 요청의 대상과 답에서도 그대로다', async () => {
	expectTypeOf(requestPins).toExtend<NonNullable<PresenterViewOptions['requestPins']>>();
	const deck = 'nine-stops';
	const text = await readFile(join(import.meta.dirname, 'decks/accept/nine-stops.json'), 'utf8');
	const shape = readDeckShape(text, { id: deck });
	if (!shape.ok) throw new Error(JSON.stringify(shape));
	const canvas = shape.deck.canvas;
	const region = requestPins.region(canvas, { x: 910, y: 730 }, { x: 500, y: 10.2 });
	expect(region).toEqual({ x: 500, y: 10, w: 410, h: 710 });
	const n = requestPins.nextNumber(requestPins.markName(1));
	if (!n || !region) throw new Error('영역을 표시하지 못했다.');
	const target = { at: 2, segment: 0, beat: 2, segmentId: 'river-a', progress: 0.4 };
	const item = { target, deck, memo: '②의 높이를 줄여 주세요.', id: '1'.repeat(32), workspace: 'draft', revision: 'v', baked: false };
	const body = selectedBody(item, [{ n, region }], canvas);
	if (!body) throw new Error('요청을 만들지 못했다.');
	const id = '9cb8e38c-af72-48f9-8b24-062821914c20';
	const checked = validateRequest('draft', 'decks/nine-stops/requests/' + id + '.json', {
		id, at: '2026-12-29T03:00:00Z', status: 'open', text: body.text, target: body.target
	}, { workspace: 'draft', decks: [shape.deck], scenes: [], items: [], sets: [], themes: [] });
	if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
	expect(readAnswer(checked.value, item.target, body)).toEqual({ id, status: 'open', reply: null });
});
