import { spawn } from 'node:child_process';
import { access, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { HUB, tempDir } from '../helpers/build.ts';

// 손 점검(docs/checks/safari-manual.md)에 쓸 탐침을 굽는 `pnpm safari:bake <낼 폴더>`. 실제 명령 길(node 로 스크립트를
// 바로 돌린다)로 본다.

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

type Run = { code: number | null; stdout: string; stderr: string };

function safariBake(out: string, cwd = HUB): Promise<Run> {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [join(HUB, 'scripts/safari/manual-bake.ts'), out], {
			cwd,
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let stdout = '';
		let stderr = '';
		child.stdout.on('data', (b: Buffer) => (stdout += b.toString('utf8')));
		child.stderr.on('data', (b: Buffer) => (stderr += b.toString('utf8')));
		child.on('error', reject);
		child.on('close', (code) => resolve({ code, stdout, stderr }));
	});
}

const exists = (path: string): Promise<boolean> =>
	access(path).then(
		() => true,
		() => false
	);

it('세 꼴을 낼 폴더 아래 꼴 이름의 폴더로 굽고, 꼴 이름과 열 파일의 경로를 한 줄씩 알린다', async () => {
	const tmp = await tempDir('ph-safari-bake-');
	cleanups.push(tmp.cleanup);
	const out = join(tmp.dir, 'probes');

	const run = await safariBake(out);
	expect(run.stderr).toBe('');
	expect(run.code).toBe(0);
	const lines = run.stdout.trim().split('\n');
	expect(lines).toEqual([
		`inline-blob\t${join(out, 'inline-blob', 'index.html')}`,
		`inline-data\t${join(out, 'inline-data', 'index.html')}`,
		`folder\t${join(out, 'folder', 'index.html')}`
	]);
	for (const name of ['inline-blob', 'inline-data', 'folder'])
		expect((await stat(join(out, name, 'index.html'))).size).toBeGreaterThan(0);
	// inline 은 HTML 하나이고, folder 만 옆에 영상 파일을 둔다
	expect(await readdir(join(out, 'inline-blob'))).toEqual(['index.html']);
	expect(await readdir(join(out, 'inline-data'))).toEqual(['index.html']);
	expect(await readdir(join(out, 'folder', 'media'))).toEqual([expect.stringMatching(/^[0-9a-f]{64}\.mp4$/)]);
});

it('리포 안 폴더와 이미 있는 꼴 폴더에는 굽지 않는다', async () => {
	// 이름이 .. 로 시작해도 리포 안의 폴더다
	for (const name of ['ph-safari-bake-should-not-exist', '..ph-safari-bake-should-not-exist']) {
		const refused = await safariBake(join(HUB, name, 'probes'));
		expect(refused.code, name).toBe(2);
		expect(refused.stderr, name).toMatch(/리포 밖/);
		expect(await exists(join(HUB, name)), name).toBe(false);
	}

	const tmp = await tempDir('ph-safari-bake-');
	cleanups.push(tmp.cleanup);
	const first = await safariBake(tmp.dir);
	expect(first.code).toBe(0);
	const again = await safariBake(tmp.dir);
	expect(again.code).toBe(2);
	expect(again.stderr).toMatch(/이미 있다/);
});
