import { describe, expect, it } from 'vitest';
import { pathScopeOf, realOrSame } from './path-scope.server.ts';

// 기기의 폴더를 실제로 푼다. 어느 폴더인지는 기기마다 다르므로, 무엇이 들어 있는지만 본다.

describe('pathScopeOf', () => {
	it('세 뿌리는 주어진 꼴과 실제 경로로 roots 에, 시스템 임시 폴더 /tmp 는 두 꼴로 outside 에 든다', () => {
		const req = { hubRoot: '/nowhere/hub', contentRoot: '/nowhere/content', cacheDir: '/nowhere/cache' };
		const scope = pathScopeOf(req);
		expect(scope.roots).toEqual(expect.arrayContaining(['/nowhere/hub', '/nowhere/content', '/nowhere/cache']));
		expect(scope.outside).toEqual(expect.arrayContaining(['/tmp', realOrSame('/tmp')]));
	});
});
