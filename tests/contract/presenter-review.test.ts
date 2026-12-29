import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, expectTypeOf, it } from 'vitest';
import { readDeckShape } from '../../src/slices/deck-editing/index.server.ts';
import type { PresenterViewOptions } from '../../src/slices/presenter-view/index.ts';
import { readAnswer, selectedBody } from '../../src/slices/presenter-view/mark-request.wire.ts';
import { validateRequest } from '../../src/slices/requests/index.ts';
import { requestPins } from '../../src/slices/stage/index.ts';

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
