// 덱 계약. 덱을 읽는 슬라이스는 저마다 parser 를 가지므로, 받아야 할 덱 모음(decks/accept/)을 모두 받는지 여기서 함께 본다.
// 덱을 읽는 슬라이스는 둘이다. deck-catalog 가 파일을 열고, timeline 이 그 덱을 JSON 으로 건네받아(창 사이 메시지처럼
// 한 번 글로 썼다 읽는다) 정지 자리로 편다.
// 거절해야 할 모음(decks/reject/)은 deck-catalog 의 통합 시험이 읽고, 쓰기 검증의 계약 시험(6단계)이 함께 쓴다.
// timeline 은 그 가운데 제가 보는 규칙(판, 꼴, 멈춤점)의 덱을 같은 규칙 이름으로 거절하는지 여기서 본다.
// 덱과 장면 메타(decks/scenes.json)는 이 시험을 위해 지은 것이다. 시험이 만드는 것은 모두 리포 밖 임시 폴더에 둔다.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDeck, type FieldJson, type SceneMetaListJson } from '../../src/slices/deck-catalog/index.server.ts';
import { expandDeck, type JsonValue } from '../../src/slices/timeline/index.ts';
import { tempDir } from '../helpers/build.ts';

const DECKS = fileURLToPath(new URL('./decks/', import.meta.url));

let scenes: SceneMetaListJson;
let accept: { id: string; text: string }[];
let content: { dir: string; cleanup(): Promise<void> };

beforeAll(async () => {
	scenes = JSON.parse(await readFile(join(DECKS, 'scenes.json'), 'utf8'));
	const names = (await readdir(join(DECKS, 'accept'))).filter((n) => n.endsWith('.json')).sort();
	accept = await Promise.all(
		names.map(async (n) => ({ id: n.slice(0, -'.json'.length), text: await readFile(join(DECKS, 'accept', n), 'utf8') }))
	);
	content = await tempDir('ph-contract-decks-');
	for (const { id, text } of accept) {
		await mkdir(join(content.dir, 'decks', id), { recursive: true });
		await writeFile(join(content.dir, 'decks', id, 'deck.json'), text);
	}
});

afterAll(async () => {
	await content?.cleanup();
});

const kinds = (field: FieldJson): string[] => (field.kind === 'list' ? ['list', ...kinds(field.item)] : [field.kind]);

describe('덱 계약', () => {
	it('decks/scenes.json 은 칸 여섯 종류, 두 분류, 이어 가기 장면, 판이 1 보다 큰 장면을 쓴다', () => {
		expect(scenes.scenes.map((s) => s.id)).toEqual(scenes.scenes.map((s) => s.id).sort());
		const used = new Set(scenes.scenes.flatMap((s) => Object.values(s.fields).flatMap(kinds)));
		expect([...used].sort()).toEqual(['color', 'list', 'media', 'number', 'select', 'text']);
		expect(new Set(scenes.scenes.map((s) => s.kind))).toEqual(new Set(['continuous', 'slide']));
		expect(scenes.scenes.some((s) => s.continuable)).toBe(true);
		expect(scenes.scenes.some((s) => s.version > 1)).toBe(true);
	});

	it('accept/ 의 모든 덱을 deck-catalog 와 timeline 이 받는다', async () => {
		expect(accept.map((d) => d.id)).toEqual(
			expect.arrayContaining([
				'nine-stops',
				'no-segments',
				'tall-canvas',
				'three-parts',
				'many-sources',
				'continue-without-source',
				'unknown-transition',
				'unknown-scene'
			])
		);
		for (const { id } of accept) {
			const opened = await openDeck({ contentRoot: content.dir, id, scenes });
			expect(opened, `deck-catalog: ${id}`).toMatchObject({ ok: true });
			if (!opened.ok) continue;
			const sent: JsonValue = JSON.parse(JSON.stringify(opened.deck));
			const timeline = expandDeck(sent, scenes);
			expect(timeline, `timeline: ${id} ${JSON.stringify('errors' in timeline ? timeline.errors : null)}`).not.toHaveProperty('errors');
			// 구간마다 1 + beats.length 개의 정지 자리
			const stops = opened.deck.segments.reduce((sum, segment) => sum + 1 + segment.beats.length, 0);
			expect('stops' in timeline ? timeline.stops.length : null, `timeline: ${id}`).toBe(stops);
		}
	});

	it('timeline 은 nine-stops 를 정지 자리 아홉으로 펴고, 4와 7(번호 3과 6)의 기준 시각과 진행도가 같다', () => {
		const deck = accept.find((d) => d.id === 'nine-stops');
		const timeline = expandDeck(JSON.parse(deck?.text ?? 'null'), scenes);
		if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
		expect(timeline.stops).toHaveLength(9);
		expect([timeline.stops[6]?.at, timeline.stops[6]?.progress]).toEqual([timeline.stops[3]?.at, timeline.stops[3]?.progress]);
		expect(timeline.segments[3]?.continueFrom).toBe(0);
	});

	it('timeline 은 reject/ 가운데 판·꼴·멈춤점 규칙의 덱을 deck-catalog 와 같은 규칙 이름으로 거절한다', async () => {
		// 덱 id 와 폴더 이름의 비교, JSON 읽기, 구간 id 겹침, 장면 칸은 파일을 여는 deck-catalog 만 본다
		const theirs = ['deck-shape--id-differs-from-folder', 'deck-shape--not-json', 'duplicate-segment-id--', 'prop-field--'];
		const names = (await readdir(join(DECKS, 'reject'))).filter((n) => n.endsWith('.json') && !theirs.some((t) => n.startsWith(t)));
		expect(names.length).toBeGreaterThanOrEqual(12);
		for (const name of names) {
			const deck: JsonValue = JSON.parse(await readFile(join(DECKS, 'reject', name), 'utf8'));
			const rule = name.slice(0, name.indexOf('--'));
			const timeline = expandDeck(deck, scenes);
			expect('errors' in timeline ? [...new Set(timeline.errors.map((e) => e.rule))] : [], name).toEqual([rule]);
		}
	});
});
