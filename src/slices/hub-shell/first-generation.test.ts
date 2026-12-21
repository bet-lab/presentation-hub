/** 참고는 장면의 첫 그림을 기다리지 않는다. 이름 검증과 다른 페이지의 응답 순서는 바뀌지 않는다. */
import { expect, it, vi } from 'vitest';
import { liveLayout, workspaceLayout } from './first-generation.server.ts';

const library = '/(hub)/(live)/library';
const workspaceLibrary = '/(hub)/w/[name]/library';
const ready = { id: 'abc', scenes: ['board'], themeErrors: [] };

it('라이브 참고는 빌드보다 먼저 열리고, 장면이 없는 세대도 대기와 구별한다', async () => {
	const build = Promise.withResolvers<typeof ready | { id: null; scenes: []; themeErrors: [] }>();
	const { generation } = await liveLayout(library, () => build.promise);
	expect(generation).toHaveProperty('pending');
	build.resolve({ id: null, scenes: [], themeErrors: [] });
	expect('pending' in generation && await generation.pending).toEqual({ id: null, scenes: [], themeErrors: [] });
});

it('다른 화면은 세대 조회 오류와 지금 세대를 그대로 받는다', async () => {
	await expect(liveLayout('/(hub)/(live)/decks', async () => ready)).resolves.toEqual({ generation: ready });
	const unavailable = new Error('감시 중단');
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
