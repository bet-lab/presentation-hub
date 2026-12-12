import { describe, expect, it } from 'vitest';
import { pathScopeOf, realOrSame, relativeRoots } from './path-scope.server.ts';

// 기기의 폴더를 실제로 푼다. 어느 폴더인지는 기기마다 다르므로, 무엇이 들어 있는지만 본다.

describe('pathScopeOf', () => {
	it('세 뿌리는 주어진 꼴과 실제 경로로 roots 에, 시스템 임시 폴더 /tmp 는 두 꼴로 outside 에 든다', () => {
		const req = { hubRoot: '/nowhere/hub', contentRoot: '/nowhere/content', cacheDir: '/nowhere/cache' };
		const scope = pathScopeOf(req);
		expect(scope.roots).toEqual(expect.arrayContaining(['/nowhere/hub', '/nowhere/content', '/nowhere/cache']));
		expect(scope.outside).toEqual(expect.arrayContaining(['/tmp', realOrSame('/tmp')]));
	});
});

describe('relativeRoots', () => {
	it('작업 폴더 기준 상대 꼴은 두 마디 이상이고 위로 오르기만 하지 않는 것만 남긴다', () => {
		const cwd = '/w/hub';
		const roots = ['/w/hub/cache', '/w/hub/.c/x', '/w', '/', '/w/hub', '/other/c/.sources-1-a/hub'];
		// cache, .., ../.., '' 는 진단의 낱말이나 적힌 지정자(../../x.css)와 겹치므로 빠진다
		expect(relativeRoots(roots, cwd)).toEqual(['.c/x', '../../other/c/.sources-1-a/hub']);
	});
});
