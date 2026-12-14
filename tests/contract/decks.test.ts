// 덱 계약. 덱을 읽는 슬라이스는 저마다 parser 를 가지므로, 받아야 할 덱 모음(decks/accept/)을 모두 받는지 여기서 함께 본다.
// 지금 덱을 읽는 슬라이스는 deck-catalog 하나다. timeline 이 생기면(2단계 작업 3) 같은 모음을 그 parser 에도 넣는다.
// 거절해야 할 모음(decks/reject/)은 deck-catalog 의 통합 시험이 읽고, 쓰기 검증의 계약 시험(6단계)이 함께 쓴다.
// 덱과 장면 메타(decks/scenes.json)는 이 시험을 위해 지은 것이다. 시험이 만드는 것은 모두 리포 밖 임시 폴더에 둔다.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDeck, type FieldJson, type SceneMetaListJson } from '../../src/slices/deck-catalog/index.server.ts';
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
		}
	});
});
