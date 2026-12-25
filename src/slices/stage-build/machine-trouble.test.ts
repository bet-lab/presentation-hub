// 기기의 사정으로 난 실패의 글과 오류 코드를 가린다. 장면의 잘못을 여기에 넣으면 깨진 장면 하나가 빌드를 늘 막는다.
import { constants } from 'node:os';
import { describe, expect, it } from 'vitest';
import { machineTrouble, twice } from './machine-trouble.server.ts';

const failed = (message: string, more: object = {}) => Object.assign(new Error(message), more);

describe('기기의 사정으로 난 실패', () => {
	it.each([
		['Node 의 코드', failed('open', { code: 'EMFILE' })],
		['Node 의 글', failed('ENOSPC: no space left on device, write')],
		['Rolldown 의 글', failed('Build failed with 1 error:\n\nCould not load /a.js: Too many open files (os error 24)')],
		['운영체제마다 다른 번호', failed(`thread panicked (os error ${constants.errno.EAGAIN})`)],
		['여러 오류 가운데 하나', failed('Build failed with 2 errors', { errors: [failed('구문 오류'), failed('read', { code: 'EIO' })] })],
		['Git 의 글', failed('Command failed: git cat-file --batch\nerror: open(objects/ab): Too many open files\n', { code: 128 })],
		['제한 시간에 끊긴 명령', failed('Command failed: git ls-tree', { code: null, killed: true, signal: 'SIGTERM' })]
	])('%s', (_, error) => {
		expect(machineTrouble(error)).toBe(true);
	});

	it.each([
		['구문 오류', failed('Unexpected token (3:4)', { code: 'PARSE_ERROR' })],
		['없는 파일', failed("ENOENT: no such file or directory, open '/a.js'", { code: 'ENOENT' })],
		['다른 번호', failed('No such file or directory (os error 2)')],
		['Git 이 답한 실패', failed('Command failed: git cat-file\nfatal: Not a valid object name', { code: 128, killed: false, signal: null })],
		['소스 줄에 적힌 같은 글', failed("Unexpected token\n 3 │ const text = 'EMFILE: too many open files';\n   │ ^")],
		['오류가 아닌 값', null]
	])('%s 는 아니다', (_, error) => {
		expect(machineTrouble(error)).toBe(false);
	});

	it('그런 실패만 한 번 더 하고, 또 그러면 던진다', async () => {
		const run = async (...results: (Error | 'done')[]) => {
			let calls = 0;
			const answer = await twice(async () => {
				const result = results[calls++];
				if (result instanceof Error) throw result;
				return result;
			}).catch((error: unknown) => (error instanceof Error ? error.message : ''));
			return [answer, calls];
		};
		const full = failed('EMFILE: too many open files');
		expect(await run('done')).toEqual(['done', 1]);
		expect(await run(full, 'done')).toEqual(['done', 2]);
		expect(await run(full, full, 'done')).toEqual([full.message, 2]);
		expect(await run(failed('구문 오류'), 'done')).toEqual(['구문 오류', 1]);
	});
});
