/** 참고는 장면의 첫 그림을 기다리지 않는다. 이름 검증과 다른 페이지의 응답 순서는 바뀌지 않는다. */
import { expect, it, vi } from 'vitest';
import { liveLayout, workspaceLayout } from './first-generation.server.ts';
import { readGeneration } from './shell-generation.wire.ts';

const library = '/(hub)/(live)/library';
const decks = '/(hub)/(live)/decks';
const workspaceLibrary = '/(hub)/w/[name]/library';
const ready = { id: 'abc', scenes: ['board'], sceneNames: ['보드'], themeErrors: [], themeStyles: { default: '/g/abc/themes/default/theme-1.css' } };
const none = { id: null, scenes: [], sceneNames: [], themeErrors: [], themeStyles: {} };

it('라이브 참고는 빌드보다 먼저 열리고, 장면이 없는 세대도 대기와 구별한다', async () => {
	const build = Promise.withResolvers<typeof ready | typeof none>();
	const { generation } = await liveLayout(library, () => build.promise, false);
	expect(generation).toHaveProperty('pending');
	build.resolve(none);
	expect('pending' in generation && await generation.pending).toEqual(none);
});

it('라이브 덱의 첫 문서만 빌드가 끝나기 전에 닫힌다. 대기 중인 약속은 문서에 싣지 않는다', async () => {
	const build = Promise.withResolvers<typeof ready>();
	const read = vi.fn(() => build.promise);
	const html = await liveLayout(decks, read, false);
	expect(html).toEqual({ generation: { id: null, starting: true } });
	expect(read).toHaveBeenCalledTimes(1);
	const data = liveLayout(decks, read, true);
	const themes = liveLayout('/(hub)/(live)/themes', read, false);
	await new Promise<void>((done) => setImmediate(done));
	build.resolve(ready);
	await expect(data).resolves.toEqual({ generation: ready });
	await expect(themes).resolves.toEqual({ generation: ready });
});

it('준비된 세대는 첫 HTML에서 바로 쓰고, 빌드에 실패해 세대가 없을 때도 기다리지 않는다', async () => {
	await expect(liveLayout(decks, async () => ready, false)).resolves.toEqual({ generation: ready });
	await expect(liveLayout(decks, async () => none, false)).resolves.toEqual({ generation: none });
	await expect(liveLayout(decks, async () => none, true)).resolves.toEqual({ generation: none });
});

it('예비 요청에서 받은 테마 오류와 장면을 그대로 쓰고 대기 표식이나 깨진 답은 거절한다', () => {
	const summary = { ...ready, themeErrors: [{ theme: 'dark', rule: 'font', message: '글꼴을 찾지 못했습니다.' }] };
	expect(readGeneration({ generation: summary })).toEqual(summary);
	expect(readGeneration({ generation: none })).toEqual(none);
	expect(readGeneration({ generation: { id: null, starting: true } })).toBeNull();
	expect(readGeneration({ generation: { ...summary, scenes: [35] } })).toBeNull();
	expect(readGeneration({ generation: { ...summary, sceneNames: [] } })).toBeNull();
	expect(readGeneration({ generation: { ...summary, themeErrors: [{}] } })).toBeNull();
	expect(readGeneration({ generation: { ...summary, themeStyles: { dark: 1 } } })).toBeNull();
});

it('다른 화면은 세대 조회 오류와 지금 세대를 그대로 받는다', async () => {
	const unavailable = new Error('감시 중단');
	await expect(liveLayout(decks, async () => { throw unavailable; }, true)).rejects.toBe(unavailable);
	const home = vi.fn();
	const shell = vi.fn().mockRejectedValue(unavailable);
	await expect(workspaceLayout('/(hub)/w/[name]/scenes', home, shell)).rejects.toBe(unavailable);
	expect(home).not.toHaveBeenCalled();
});

it('없는 작업 공간은 틀을 보내기 전에 거절하고 세대 조회도 시작하지 않는다', async () => {
	const missing = new Error('없는 이름');
	const shell = vi.fn();
	await expect(workspaceLayout(workspaceLibrary, async () => { throw missing; }, shell)).rejects.toBe(missing);
	expect(shell).not.toHaveBeenCalled();
});

it('작업 공간은 승인된 이름만 먼저 보내고 뒤늦은 실패에서 서버 경로를 공개하지 않는다', async () => {
	const build = Promise.withResolvers<{ workspace: { name: string }; generation: typeof ready }>();
	const workspace = { name: 'draft' };
	const data = await workspaceLayout(workspaceLibrary, async () => workspace, () => build.promise);
	expect(data.workspace).toEqual(workspace);
	build.reject(new Error('/private/workspace'));
	expect('pending' in data.generation && await data.generation.pending).toBeNull();
});
