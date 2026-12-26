import { describe, expect, it } from 'vitest';
import { checkPreview } from '../../src/slices/deck-editing/index.server.ts';
import type { ScanResult, SceneScreenJson } from '../../src/slices/scene-catalog/index.ts';
import {
	stageScreen, type CheckPreview, type FieldJson, type ListScenesResult, type ManifestJson,
	type SceneMetaJson, type StageScreenJson
} from '../../src/slices/stage-build/index.server.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const scanContract: Same<ScanResult, ListScenesResult> = true;
const screenContract: Same<SceneScreenJson['generation'], StageScreenJson['generation']> = true;
const checkContract: Same<typeof checkPreview, CheckPreview> = true;

const number: FieldJson = { kind: 'number', label: '수', description: null, unit: null, min: 0, max: 10, step: null };
const scene = (id: string, preview: unknown, item: FieldJson = number) => {
	const variantOf = id.includes('--') ? id.split('--')[0] ?? null : null;
	const meta: SceneMetaJson = {
		id, name: '수 목록', version: variantOf ? 2 : 1, variantOf, kind: 'slide',
		anchors: [], continuable: false, beatDur: 800, beats: variantOf ? [1] : [0.17, 1],
		fields: { values: { kind: 'list', description: null, item } }
	};
	return { js: id + '.js', css: [], preview, meta };
};

function screen(scenes: ManifestJson['scenes'], check: CheckPreview = checkPreview) {
	const manifest = { id: '0123456789abcdef', player: { js: 'player.js', css: [], html: 'player.html' }, scenes, themes: {} };
	const result: SceneScreenJson = stageScreen({ generation: { dir: '/cache', manifest, themeErrors: [] }, lastBuild: null }, check);
	return result.generation?.scenes ?? [];
}

describe('장면 목록과 미리보기 검사 계약', () => {
	it('양쪽 목록, 화면과 칸 검사의 꼴이 같다', () => {
		expect([scanContract, screenContract, checkContract]).toEqual([true, true, true]);
	});

	it('원본 값과 멈춤점을 두 장면의 실제 판에 걸고 변형의 단독 값은 그대로 둔다', () => {
		const original = { values: [2, 7] };
		const own = { values: [1] };
		const checked: [string, number, unknown, number[]][] = [];
		const items = screen({
			'a--wide': scene('a--wide', own), a: scene('a', original)
		}, (meta, props, beats) => {
			checked.push([meta.id, meta.version, props, beats]);
			return checkPreview(meta, props, beats);
		});
		expect(items.map((item) => item.id)).toEqual(['a', 'a--wide']);
		expect(items[0]).toMatchObject({ name: '수 목록', beats: [0.17, 1], beatDur: 800, variantOf: null, comparison: null, preview: original });
		expect(items[1]).toMatchObject({ beats: [1], variantOf: 'a', comparison: { ok: true }, preview: own, previewError: null });
		expect(checked).toContainEqual(['a', 1, original, [0.17, 1]]);
		expect(checked).toContainEqual(['a--wide', 2, original, [0.17, 1]]);
	});

	it('원본이 없거나 원본 미리보기가 잘못됐으면 유효한 변형을 단독으로 남긴다', () => {
		const own = { values: [1] };
		const variant = scene('a--wide', own);
		for (const items of [
			screen({ 'a--wide': variant }),
			screen({ a: scene('a', null), 'a--wide': variant }),
			screen({ a: scene('a', { values: [-1] }), 'a--wide': variant }),
			screen({ a: scene('a', { values: [1], extra: 2 }), 'a--wide': variant })
		]) {
			expect(items.at(-1)).toMatchObject({ preview: own, previewError: null, comparison: { ok: false, reason: expect.stringContaining('원본') } });
		}
	});

	it('중첩 값이 변형의 범위를 벗어나면 실패 위치를 알리고, 자기 미리보기 오류만으로는 비교를 막지 않는다', () => {
		const items = screen({
			a: scene('a', { values: [1, 7] }),
			'a--narrow': scene('a--narrow', { values: [1] }, { ...number, max: 5 }),
			'a--wide': scene('a--wide', { values: ['글'] })
		});
		expect(items[1]).toMatchObject({ previewError: null, comparison: { ok: false, reason: expect.stringContaining('props/values/1') } });
		expect(items[2]).toMatchObject({ previewError: expect.stringContaining('props/values/0'), comparison: { ok: true } });
	});
});
