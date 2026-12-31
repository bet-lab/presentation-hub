/** 테마 화면이 그림의 틀에 여백과 글자를 묻는 말을 무대가 읽고, 무대가 답한 값을 테마 화면이 빠짐없이 얻어야 한다. */
import { expect, it } from 'vitest';
import { inspectReply, readInspectQuery, type InspectionJson } from '../../src/slices/stage/inspect.wire.ts';
import { readPictureQuery } from '../../src/slices/stage/object.wire.ts';
import { inspectQuery, readInspection } from '../../src/slices/themes/theme-inspect.wire.ts';

const canvas = { w: 1280, h: 720 };
const box = { x: 64, y: 56, w: 534.34, h: 50.8 };
const guide = { drawn: 62, token: '--layout-margin-right', theme: 64 };
const inspection: InspectionJson = {
	guides: {
		margins: { top: guide, right: guide, bottom: { ...guide, theme: null }, left: guide },
		title: { box, baselines: [97.01, 148] }, columns: { box, tracks: [{ x: 64, w: 568 }, { x: 648, w: 568 }], gap: guide }
	},
	elements: [{ name: '제목', text: '규칙', box }],
	picked: {
		at: 0, name: '제목', text: '규칙', box, place: { kind: 'theme', tokens: ['--layout-margin-left', '--layout-title-top'], exact: true }, width: { kind: 'unknown' },
		letters: {
			size: { value: 45, source: { kind: 'deck', tokens: ['--font-size-xl'], exact: true } }, written: 45,
			weight: { value: 700, source: { kind: 'element' } }, leading: { value: null, source: { kind: 'browser' } }, tracking: { value: -1.57, source: { kind: 'scene' } },
			families: { value: [{ name: 'heading', own: true }, { name: 'sans-serif', own: false }], source: { kind: 'theme', tokens: ['--font-heading'], exact: false } }
		}
	}
};

it('누른 점과 목록에서 고른 차례, 고른 것 없음이 그대로 왕복하고 물체를 찾는 물음과 섞이지 않는다', () => {
	for (const pick of [null, { at: 0 }, { x: 12.5, y: 700 }]) {
		const query = inspectQuery(3, 0, canvas, pick);
		expect(readInspectQuery(query)).toEqual(query);
		expect(readPictureQuery(query)).toBeNull();
	}
	const query = readInspectQuery(inspectQuery(3, 2, canvas, null));
	if (!query) throw new Error('물음을 읽지 못했다.');
	for (const picked of [inspection.picked, null, { missed: 'empty' as const }, { missed: 'page-frame' as const }]) {
		const answer = inspectReply(query, { ...inspection, picked });
		expect(readInspection(answer)).toEqual(answer);
	}
	expect(readInspection(inspectReply(query, { guides: { margins: null, title: null, columns: null }, elements: [], picked: null }))).toMatchObject({ serial: 3, stop: 2 });
});

it('꼴이 다른 물음과 답은 받지 않는다', () => {
	const query = inspectQuery(3, 2, canvas, null);
	for (const patch of [{ serial: 0 }, { stop: -1 }, { stop: undefined }, { w: 0 }, { pick: undefined }, { pick: { x: NaN, y: 1 } }, { pick: { at: -1 } }, { pick: { at: 0, x: 1 } }, { extra: 1 }]) {
		expect(readInspectQuery({ ...query, ...patch })).toBeNull();
	}
	const read = readInspectQuery(query);
	if (!read) throw new Error('물음을 읽지 못했다.');
	const answer = inspectReply(read, inspection);
	for (const patch of [{ type: 'picture-found' }, { serial: undefined }, { guides: {} }, { elements: null }, { picked: { missed: '다름' } }, { picked: { ...inspection.picked, letters: undefined } }]) {
		expect(readInspection({ ...answer, ...patch })).toBeNull();
	}
});
