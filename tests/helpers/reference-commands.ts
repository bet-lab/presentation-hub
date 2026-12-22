import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, onTestFinished, vi } from 'vitest';
import { readLibraryAt } from '../../src/apps/library.server.ts';
import { HUB, tempDir } from './build.ts';
import { cleanAll } from './clean-all.ts';
import { gitIn } from './content-repo.ts';
import { run } from './hub-commands.ts';
import { startHub } from './hub.ts';

/** 내용과 기기 저장소는 시험마다 비어 있다. 작업 사본은 try의 출력에서만 찾는다. */
export async function referenceFixture() {
	const { dir, cleanup } = await tempDir('ph-collect-');
	const close = [cleanup];
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		await cleanAll(close.reverse());
	});
	const live = join(dir, 'live content');
	await mkdir(live);
	const git = gitIn(live);
	await git('init', '-q', '-b', 'main');
	for (const file of ['package.json', 'pnpm-lock.yaml']) await copyFile(join(HUB, 'examples/content', file), join(live, file));
	await writeFile(join(live, '.gitignore'), 'node_modules/\n');
	await git('add', '-A');
	await git('commit', '-qm', '빈 라이브러리');
	const hub = await startHub({ content: live, env: {
		HOME: dir, XDG_CONFIG_HOME: dir, HUB_AUTOSAVE_MS: '120000', pnpm_config_offline: 'true'
	} });
	close.push(hub.close);
	vi.stubEnv('HUB_SERVER', hub.url);
	vi.stubEnv('HUB_TEST_REFERENCE_ORIGIN', '');
	/** 실제 허브 명령의 종료 코드까지 확인한다. */
	async function hubCli(cwd: string, ...args: string[]) {
		const result = await run(process.execPath, [join(HUB, 'build/hub.js'), ...args], cwd);
		expect(result.code, result.output + hub.output()).toBe(0);
		return result.output;
	}
	const output = await hubCli(dir, 'try', 'museum');
	const match = /^작업 사본 (.+)$/m.exec(output);
	if (!match) throw new Error(output);
	const root = match[1];
	const trial = gitIn(root);
	const baseline = await git('rev-parse', 'HEAD');
	/** 원본은 메타가 가리킨 기기 저장소에서 읽는다. */
	function object(ref: string) {
		expect(ref).toMatch(/^media:[0-9a-f]{64}$/);
		return join(live, '.git/hub/media/objects', ref.slice(6, 8), ref.slice(6));
	}
	/** 새 파일이 여러 개여도 저장은 딱 한 커밋이다. 실패한 명령은 어떤 파일도 남길 수 없다. */
	async function command(code: number, action: string, ...args: string[]) {
		const before = (await trial('rev-parse', 'HEAD')).trim();
		const cwd = args.includes('--checkout') ? dir : root;
		const result = await run('pnpm', ['--dir', HUB, 'ref:' + action, ...args], cwd);
		expect(result.code, result.output + hub.output()).toBe(code);
		expect(await trial('status', '--porcelain')).toBe('');
		expect(await git('rev-parse', 'HEAD')).toBe(baseline);
		expect(await git('status', '--porcelain')).toBe('');
		const head = (await trial('rev-parse', 'HEAD')).trim();
		if (code !== 0) {
			expect(head).toBe(before);
			return result.output;
		}
		expect((await trial('rev-parse', 'HEAD^')).trim()).toBe(before);
		expect(result.output).toContain('HEAD ' + head);
		return result.output;
	}
	/** 항목 하나를 모은 명령은 출력의 id로 저장 결과를 찾는다. */
	async function collect(code: number, action: string, ...args: string[]) {
		const output = await command(code, action, ...args);
		if (code !== 0) return output;
		const ids = collectedIds(output);
		expect(ids, output).toHaveLength(1);
		return ids[0];
	}
	/** 라이브의 기준점은 검사 뒤까지 그대로이며 반영 후에만 두 목록이 같아진다. */
	async function land() {
		const pending = await readLibraryAt(root);
		expect(pending.ok).toBe(true);
		expect(await hubCli(root, 'check')).toContain('검사 통과');
		expect(await git('rev-parse', 'HEAD')).toBe(baseline);
		expect(await readLibraryAt(live)).toMatchObject({ ok: true, value: { items: [] } });
		await hubCli(root, 'land');
		expect(await git('rev-parse', 'HEAD')).not.toBe(baseline);
		expect(await readLibraryAt(live)).toEqual(pending);
	}
	return { root, dir, live, object, collect, command, land, hubCli, trial, server: hub.url };
}

/** 스키마 검사에 성공한 항목만 쓴다. */
export async function item(root: string, id: string) {
	const result = await readLibraryAt(root);
	if (!result.ok) throw new Error(JSON.stringify(result.issues));
	const found = result.value.items.find((entry) => entry.id === id);
	if (!found) throw new Error('저장된 항목이 없다.');
	return found;
}

/** 묶음이나 파일 경로가 항목 이름으로 섞이지 않는지 확인한다. */
export function collectedIds(output: string) {
	return [...output.matchAll(/^항목 ([a-z0-9-]+)$/gm)].map((match) => match[1]);
}
