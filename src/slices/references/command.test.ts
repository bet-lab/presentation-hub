/** 공통 옵션은 모든 수집 명령에서 같고, 개별 옵션은 다른 명령이나 재개로 새지 않는다. */
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { referenceMain, type ReferencePorts } from './command.server.ts';

afterEach(() => { vi.restoreAllMocks(); });

/** 인수 검사와 재개는 서버에 새 수집을 요청하거나 매체를 준비할 수 없다. */
function ports() {
	return {
		collect: vi.fn<ReferencePorts['collect']>(),
		resume: vi.fn<ReferencePorts['resume']>().mockResolvedValue({ commit: 'a'.repeat(40) }),
		prepare: vi.fn<ReferencePorts['prepare']>(),
		document: vi.fn<ReferencePorts['document']>(),
		library: vi.fn<ReferencePorts['library']>()
	};
}

it('입력이 없거나 중복되거나 다른 명령과 섞이면 사본을 열지 않는다', async () => {
	const service = ports();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	for (const args of [
		['import', '--repo', 'source'], ['import', '--state', 'state'],
		['import', '--repo', 'source', '--state', 'state', '--set', '  '],
		['import', '--repo', 'source', '--state', 'state', '--item', 'one', '--item', 'two'],
		['import', '--repo', 'source', '--state', 'state', 'folder'],
		['canvas', 'folder'], ['canvas', 'folder', '--from', 'site-a', '--to', '2'],
		['canvas', 'folder', '--from', 'site-a', '--slug', ''],
		['deck', 'file', '--state', 'state'], ['site', 'url', '--slug', 'sky'],
		['effect', 'file', '--from', '1', '--to', '2', '--set', 'sky'],
		['import', '--resume', '--item', 'sun'], ['canvas', '--resume', 'folder'],
		['canvas', '--resume', '--from', 'site-a'], ['import', '--resume', '--checkout', 'relative']
	]) {
		expect(await referenceMain(args, {}, process.cwd(), service), args.join(' ')).toBe(1);
	}
	expect(service.collect).not.toHaveBeenCalled();
	expect(service.resume).not.toHaveBeenCalled();
});

it.each(['site', 'deck', 'effect', 'canvas', 'import'])('%s 재개는 지정한 사본과 서버에 고정 계획만 요청한다', async (action) => {
	const service = ports();
	const log = vi.spyOn(console, 'log').mockImplementation(() => {});
	const env = { npm_lifecycle_event: 'ref:' + action, INIT_CWD: resolve('original') };
	const cwd = resolve('selected');
	const server = 'http://127.0.0.1:4567';
	const args = [action, '--resume', '--checkout', cwd, '--server', server];
	expect(await referenceMain(args, env, process.cwd(), service)).toBe(0);
	expect(service.resume).toHaveBeenCalledExactlyOnceWith({ env, cwd, server });
	expect(service.collect).not.toHaveBeenCalled();
	expect(log).toHaveBeenCalledExactlyOnceWith('저장을 마쳤습니다. HEAD ' + 'a'.repeat(40));
});
