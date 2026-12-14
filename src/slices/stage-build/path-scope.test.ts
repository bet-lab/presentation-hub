import { describe, expect, it } from 'vitest';
import { buildMessage } from './generation.wire.ts';
import { pathScopeOf, realOrSame, withSnapshotRoots } from './path-scope.server.ts';

// 기기의 폴더를 실제로 푼다. 어느 폴더인지는 기기마다 다르므로, 무엇이 들어 있는지만 본다.

describe('pathScopeOf', () => {
	it('세 뿌리는 주어진 꼴과 실제 경로로 roots 에, 시스템 임시 폴더 /tmp 는 두 꼴로 outside 에 든다', () => {
		const req = { hubRoot: '/nowhere/hub', contentRoot: '/nowhere/content', cacheDir: '/nowhere/cache' };
		const scope = pathScopeOf(req);
		expect(scope.roots).toEqual(expect.arrayContaining(['/nowhere/hub', '/nowhere/content', '/nowhere/cache']));
		expect(scope.outside).toEqual(expect.arrayContaining(['/tmp', realOrSame('/tmp')]));
	});
});

describe('withSnapshotRoots', () => {
	const req = { hubRoot: '/nowhere/w/hub', contentRoot: '/nowhere/w/content', cacheDir: '/nowhere/w/cache' };
	const snapshot = ['/nowhere/w/cache/.sources-1-a/hub', '/nowhere/w/cache/.sources-1-a/content'];

	it('사본의 두 뿌리는 절대 꼴과 작업 폴더 기준 상대 꼴로 모두 뗀다', () => {
		const scope = withSnapshotRoots(pathScopeOf(req), snapshot, '/nowhere/w/hub');
		expect(buildMessage('in ../cache/.sources-1-a/content/scenes/a.ts and /nowhere/w/cache/.sources-1-a/hub/src/x.ts', scope)).toBe(
			'in scenes/a.ts and src/x.ts'
		);
	});

	it('사본 밖의 상대 경로는 캐시와 겹쳐도 작성자가 쓴 그대로 둔다', () => {
		const scope = withSnapshotRoots(pathScopeOf(req), snapshot, '/nowhere/w/hub');
		expect(buildMessage("import '../cache/no-such.ts' 를 찾지 못했다", scope)).toBe("import '../cache/no-such.ts' 를 찾지 못했다");
		const nested = { ...req, cacheDir: '/nowhere/w/hub/api/v1' };
		const inside = withSnapshotRoots(pathScopeOf(nested), ['/nowhere/w/hub/api/v1/.sources-1-a/hub'], '/nowhere/w/hub');
		expect(buildMessage("1 | fetch('/api/v1/items');", inside)).toBe("1 | fetch('/api/v1/items');");
		expect(buildMessage('api/v1/.sources-1-a/hub/src/x.ts:3:1', inside)).toBe('src/x.ts:3:1');
	});
});
