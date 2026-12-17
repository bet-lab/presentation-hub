import { describe, expect, it } from 'vitest';
import { loadWorkspaceMenu } from './workspace-menu.client.ts';
import { readWorkspaceMenu } from './workspace-menu.wire.ts';

describe('작업 공간 메뉴가 읽는 목록', () => {
	it('이름, 브랜치, 열 수 있는지, 열 수 없는 까닭을 읽는다', () => {
		const list = {
			workspaces: [
				{ name: 'draft', branch: 'feature/draft', openable: true, blocked: null },
				{ name: 'loose', branch: null, openable: true, blocked: null },
				{ name: 'Draft_1', branch: 'upper', openable: false, blocked: '이름은 소문자·숫자·하이픈으로 64자까지 쓸 수 있습니다' }
			]
		};
		expect(readWorkspaceMenu(list)).toEqual(list.workspaces);
		expect(readWorkspaceMenu({ workspaces: [] })).toEqual([]);
	});

	it('모르는 칸은 버린다', () => {
		expect(readWorkspaceMenu({ workspaces: [{ name: 'draft', branch: null, openable: true, blocked: null, extra: 1 }], more: true })).toEqual([
			{ name: 'draft', branch: null, openable: true, blocked: null }
		]);
	});

	it('꼴이 틀린 답은 거절한다', () => {
		for (const raw of [
			null,
			'workspaces',
			[],
			{},
			{ workspaces: null },
			{ workspaces: [{ name: 'draft' }] },
			{ workspaces: [{ name: 1, branch: null, openable: true, blocked: null }] },
			{ workspaces: [{ name: 'draft', branch: 1, openable: true, blocked: null }] },
			{ workspaces: [{ name: 'draft', branch: null, openable: 'yes', blocked: null }] },
			// 열 수 있는데 까닭이 있거나, 열 수 없는데 까닭이 없다
			{ workspaces: [{ name: 'draft', branch: null, openable: true, blocked: '까닭' }] },
			{ workspaces: [{ name: 'draft', branch: null, openable: false, blocked: null }] }
		]) {
			expect(readWorkspaceMenu(raw), JSON.stringify(raw)).toBeNull();
		}
	});
});

describe('작업 공간 목록 받기', () => {
	const respond =
		(body: unknown, init: ResponseInit = {}) =>
		async (): Promise<Response> =>
			new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, ...init });

	it('받은 주소의 목록을 받아 읽는다', async () => {
		const asked: string[] = [];
		const fetch = async (input: string): Promise<Response> => {
			asked.push(input);
			return respond({ workspaces: [{ name: 'draft', branch: 'draft', openable: true, blocked: null }] })();
		};
		expect(await loadWorkspaceMenu({ url: '/workspaces.json', fetch })).toEqual([{ name: 'draft', branch: 'draft', openable: true, blocked: null }]);
		expect(asked).toEqual(['/workspaces.json']);
	});

	it('실패한 답, 꼴이 틀린 답, JSON 이 아닌 답, 닿지 못한 요청은 받지 못한 것이다', async () => {
		const url = '/workspaces.json';
		expect(await loadWorkspaceMenu({ url, fetch: respond({ workspaces: [] }, { status: 503 }) })).toBeNull();
		expect(await loadWorkspaceMenu({ url, fetch: respond({ workspaces: 'none' }) })).toBeNull();
		expect(await loadWorkspaceMenu({ url, fetch: async () => new Response('<html>') })).toBeNull();
		expect(
			await loadWorkspaceMenu({
				url,
				fetch: async () => {
					throw new TypeError('Failed to fetch');
				}
			})
		).toBeNull();
	});
});
