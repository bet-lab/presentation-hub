import { describe, expect, it } from 'vitest';
import { WritePath } from './write.values.ts';

describe('쓸 경로 검사', () => {
	it.each([
		'deck.json', 'decks/2026-talk/deck.json', 'library/pages/A_1.v2/image.PNG', 'a.git', 'con.', 'my-git~1x/file',
		'한글/한 줄', 'a\tb\nc', '-file', '_notes/a', '.gitignore', 'a/.github/x', 'node_modules_old/a', 'a/my-node_modules'
	])('%j은 고치지 않고 그대로 받는다', (name) => {
		expect(WritePath.parse(name)?.text).toBe(name);
	});

	it.each([
		'', '/', '/a', 'a/', 'a//b', '.', '..', 'a/./b', 'a/../b', 'c:', 'C:/a', 'c:a', 'a\\b', 'a\0b', '\ud800',
		'.git', '.GIT/config', 'a/.git', 'a/.git/config', '.git.', '.git /x', 'git~1', 'a/GIT~1/config', '.g\u200cit/config',
		'.hub', 'a/.HUB/x', 'node_modules', 'a/node_modules/b', 'Node_Modules/b', 'node_modules.', 'a/node_modules. /b', 'node_\u200bmodules/b'
	])('%j은 받지 않는다', (name) => {
		expect(WritePath.parse(name)).toBeNull();
	});

	it.each([undefined, null, 1, ['a'], { toString: () => 'a' }])('문자열이 아닌 %j은 받지 않는다', (raw) => {
		expect(WritePath.parse(raw)).toBeNull();
	});
});
