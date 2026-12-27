/** 서버가 허용한 공통 입력과 단독 입력 사이에 값이 섞이지 않는지 본다. */
import { describe, expect, it } from 'vitest';
import { playableIds, previewScenes, sceneFamilies } from './compare.client.ts';
import type { ScreenSceneJson } from './catalog.wire.ts';

const original: ScreenSceneJson = {
	id: 'a', name: '원본', variantOf: null, base: true, beats: [0.2, 1], beatDur: 800, previewError: null, comparison: null,
	js: 'a.js', css: [], preview: { title: '제목' }
};
const variant: ScreenSceneJson = {
	...original, id: 'a--b', name: '변형', variantOf: 'a', js: 'b.js', beats: [0.3, 1], beatDur: 2000,
	preview: { title: 4 }, previewError: '문자가 필요하다.', comparison: { ok: true }
};

describe('장면 화면에서의 묶음과 공통 입력', () => {
	it('재생 표시는 비교할 원본의 멈춤점을 따르고 단독 미리보기 오류는 뺀다', () => {
		expect([...playableIds([original, variant])]).toEqual([original.id, variant.id]);
		expect([...playableIds([{ ...original, beats: [] }, variant])]).toEqual([]);
		expect([...playableIds([variant])]).toEqual([]);
	});
	it('순서가 엇갈려도 원본을 앞세우고 짝 없는 변형은 남긴다', () => {
		const missing = { ...variant, id: 'c--d', variantOf: 'c' };
		const scenes = [variant, missing, original];
		expect([...sceneFamilies(scenes)]).toEqual([['a', [original, variant]], ['c', [missing]]]);
		expect(scenes).toEqual([variant, missing, original]);
	});
	it('변형의 단독 입력 오류와 관계없이 두 무대가 같은 입력과 눈금을 쓴다', () => {
		const scenes = [original, variant];
		const { first, second } = previewScenes(scenes, variant, false);
		expect(first).toBe(original);
		expect(second?.preview).toBe(original.preview);
		expect(second?.beats).toBe(original.beats);
		expect(second?.beatDur).toBe(original.beatDur);
		expect(second?.previewError).toBeNull();
		expect(second?.js).toBe(variant.js);
		expect(previewScenes(scenes, variant, true)).toEqual({ first: variant, second: null, notice: null });
		expect(variant.preview).toEqual({ title: 4 });
	});
	it('비교가 거절되거나 원본이 없어도 고른 변형을 자기 입력으로 보이고 까닭을 준다', () => {
		const rejected = { ...variant, comparison: { ok: false, reason: '입력 오류' } } as const;
		const alone = { first: rejected, second: null, notice: '입력 오류' };
		expect(previewScenes([original, rejected], rejected, false)).toEqual(alone);
		expect(previewScenes([rejected], rejected, false)).toEqual(alone);
		// 나란히 보다가 단독으로 바꾼 뒤에 비교가 거절됐어도 까닭은 남는다
		expect(previewScenes([original, rejected], rejected, true)).toEqual(alone);
		const broken = { ...original, previewError: '원본이 틀렸다.' };
		expect(previewScenes([broken, variant], variant, false)).toEqual({ first: variant, second: null, notice: '원본이 틀렸다.' });
	});
});
