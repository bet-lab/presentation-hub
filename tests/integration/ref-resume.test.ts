/** 수집 승인과 파일 설치 사이에 생긴 별도 편집을 실제 CLI와 허브가 보존하는지 확인한다. */
import { copyFile, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { expect, it } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { run } from '../helpers/hub-commands.ts';
import { referenceFixture } from '../helpers/reference-commands.ts';

/** 승인한 계획과 기록, 원본·준비 파일을 이름과 바이트로 비교한다. */
async function pending(admin: string) {
	const files = (await readdir(admin)).filter((name) => name.startsWith('hub-collect')).sort();
	return Promise.all(files.map(async (name) => [name, await readFile(join(admin, name))]));
}

it('승인 직후와 설치 직후의 별도 편집을 먼저 알리고, 편집을 보관한 뒤에만 수집 한 건을 저장한다', async () => {
	const { dir, root, trial, hubCli, command } = await referenceFixture();
	await hubCli(root, 'deck', 'new', 'demo');
	await hubCli(root, 'save');
	const path = 'decks/demo/deck.json';
	const deck = join(root, path);
	const original = await readFile(deck, 'utf8');
	const edited = JSON.stringify({ ...JSON.parse(original), title: '별도 편집 원문' });
	const source = join(dir, 'Orbit.pdf');
	const doc = await PDFDocument.create();
	doc.addPage([640, 360]).drawText('Orbit');
	const bytes = Buffer.from(await doc.save());
	await writeFile(source, bytes);

	// 첫 실행은 승인 응답 직후, 재개는 파일을 놓고 완료 요청을 전송하기 직전에 끝낸다.
	const stop = join(dir, 'stop.mjs');
	await writeFile(stop, `
		import { subscribe } from 'node:diagnostics_channel';
		const resume = process.argv.includes('--resume');
		let count = 0;
		subscribe(resume ? 'http.client.request.created' : 'http.client.response.finish', ({ request, response }) => {
			if (request.path === '/api/hub/collect' && (resume || response.statusCode === 200) && ++count === 2) process.exit(89);
		});
	`);
	const ref = join(HUB, 'build/ref.js');
	const interrupt = async (input: string) => {
		const cut = await run(process.execPath, ['--import', pathToFileURL(stop).href, ref, 'deck', input], root);
		expect(cut.code, cut.output).toBe(89);
	};
	await interrupt(source);
	const admin = (await trial('rev-parse', '--absolute-git-dir')).trim();
	const head = await trial('rev-parse', 'HEAD');
	const { token } = JSON.parse(await readFile(join(admin, 'hub-collect.json'), 'utf8'));
	const status = () => trial('--no-optional-locks', 'status', '--porcelain', '-uall');
	expect(await status()).toBe('');
	const blocked = async (name: string) => {
		const records = await pending(admin);
		const index = await readFile(join(admin, 'index'));
		const changes = await status();
		const result = await run(process.execPath, [ref, 'deck', '--resume'], root);
		expect(result.code, result.output).toBe(1);
		for (const output of [result.output, await hubCli(root, 'status')]) {
			expect(output).toContain('수집 대상 밖');
			expect(output).toContain(JSON.stringify(name));
			expect(output).toMatch(/사본 밖.*보관.*HEAD.*hub status.*다시 적용/);
			expect(output).toContain('수집 기록');
			expect(output).not.toMatch(/--resume|별도 편집 원문|저장됨/);
			expect(output).not.toContain(token);
		}
		expect(await trial('rev-parse', 'HEAD')).toBe(head);
		expect(await status()).toBe(changes);
		expect(await readFile(join(admin, 'index'))).toEqual(index);
		expect(await pending(admin)).toEqual(records);
		expect(await readFile(source)).toEqual(bytes);
	};
	await writeFile(deck, edited);
	await blocked(path);
	expect(await readFile(deck, 'utf8')).toBe(edited);
	const backup = join(dir, 'my-deck.json');
	await copyFile(deck, backup);
	await writeFile(deck, original);
	expect(await hubCli(root, 'status')).toContain('ref:deck --resume');
	await interrupt('--resume');
	expect(await status()).toContain('?? library/items/deck-');
	const note = 'my notes\n2.txt';
	await writeFile(join(root, note), '별도 편집 원문');
	await blocked(note);
	await rename(join(root, note), join(dir, note));
	expect(await readFile(join(dir, note), 'utf8')).toBe('별도 편집 원문');
	expect(await hubCli(root, 'status')).toContain('ref:deck --resume');
	await command(0, 'deck', '--resume');
	expect(await trial('rev-parse', 'HEAD^')).toBe(head);
	expect(await trial('show', 'HEAD:' + path)).toBe(original);
	expect(await pending(admin)).toEqual([]);
	const collected = await trial('rev-parse', 'HEAD');
	await copyFile(backup, deck);
	await hubCli(root, 'save');
	expect(await trial('rev-parse', 'HEAD^')).toBe(collected);
	expect(await trial('show', 'HEAD:' + path)).toBe(edited);
	expect(await hubCli(root, 'check')).toContain('검사 통과');
}, 120_000);
