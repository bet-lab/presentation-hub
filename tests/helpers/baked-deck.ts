import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { expect, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { HUB } from './build.ts';

/** 한 번 구워 옮긴 파일의 주소와 그 문서가 읽을 수 있는 옆 파일 주소. */
export type Exported = { url: string; files: Set<string> };

/** 다른 기기로 옮기듯 완성된 파일만 한글과 공백이 든 새 폴더에 푼다. */
export async function bake(dir: string, id: string, mode: 'inline' | 'folder', content?: string): Promise<Exported> {
	const destination = join(dir, '발표 자료', id);
	const out = mode === 'folder' ? join(dir, id + '.zip') : join(destination, id + '.html');
	const args = [join(HUB, 'build/bake.js'), id, '--mode', mode, '--out', out];
	if (content) args.push('--content', content);
	await promisify(execFile)(process.execPath, args, {
		cwd: HUB, env: { ...process.env, HUB_CACHE_DIR: join(dir, 'cache') }
	});
	const files = new Set<string>();
	if (mode === 'inline') return { url: pathToFileURL(out).href, files };
	for (const [name, bytes] of Object.entries(unzipSync(await readFile(out)))) {
		if (name !== 'index.html' && !/^media\/[a-f0-9]{64}\.[a-z0-9]+$/.test(name)) throw new Error('예상하지 않은 ZIP 항목 ' + name);
		const file = join(destination, name);
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, bytes, { flag: 'wx' });
		if (name !== 'index.html') files.add(pathToFileURL(file).href);
	}
	return { url: pathToFileURL(join(destination, 'index.html')).href, files };
}

/** 새 창과 미리보기까지 문서·옆 매체·내장 바이트 이외의 요청, 처리하지 못한 예외를 모은다. */
export async function offline(page: Page, baked: Exported): Promise<() => void> {
	const context = page.context();
	await context.setOffline(true);
	const errors: string[] = [];
	const accessed = new Set<string>();
	context.on('weberror', (error) => errors.push(error.error().message));
	context.on('request', (request) => {
		const url = new URL(request.url());
		if (url.protocol === 'blob:' || url.protocol === 'data:') return;
		url.hash = '';
		if (baked.files.has(url.href)) accessed.add(url.href);
		else if (url.href !== baked.url) errors.push(url.href);
	});
	await page.goto(baked.url);
	await ready(page);
	return () => {
		expect(errors).toEqual([]);
		if (baked.files.size > 0) expect(accessed.size).toBeGreaterThan(0);
	};
}

/** 캡처 창구는 무대의 이동과 글꼴·매체가 준비된 뒤에 끝난다. */
export const ready = (page: Page) => page.evaluate(() => window.__deck.ready());
