import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isFileLoadingAllowed, resolveConfig, type Connect, type InlineConfig, type ViteDevServer } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ContentPaths } from '../../vite/content.ts';
import { fsBoundary, realpathGuard, VITE_DEFAULT_DENY } from '../../vite/fs-boundary.ts';

// 개발 서버의 server.environments.client.config 와 같은 꼴(설정 + client 환경 설정)을 Vite로 만든다.
async function clientConfig(inline: InlineConfig) {
	const config = await resolveConfig({ configFile: false, logLevel: 'silent', ...inline }, 'serve');
	return Object.assign({}, config, config.environments.client);
}

const hub = '/hub';
const content: ContentPaths = {
	root: '/work/talks',
	scenes: '/work/talks/scenes',
	themes: '/work/talks/themes',
	decks: '/work/talks/decks',
	media: '/work/talks/media',
	library: '/work/talks/library'
};

it('allows exactly the hub root, content scenes and content themes', () => {
	expect(fsBoundary(hub, content).allow).toEqual([hub, content.scenes, content.themes]);
});

it('keeps every Vite default deny entry', async () => {
	const { server } = await resolveConfig({ configFile: false, logLevel: 'silent' }, 'serve');
	expect(VITE_DEFAULT_DENY).toEqual(server.fs.deny);
});

it('adds decks, media and library of the content folder', () => {
	expect(fsBoundary(hub, content).deny).toEqual([
		...VITE_DEFAULT_DENY,
		'/work/talks/decks/**',
		'/work/talks/media/**',
		'/work/talks/library/**'
	]);
});

it('still denies decks, media and library when the content path has glob characters', async () => {
	// 괄호·중괄호는 glob 문법이라 그대로 두면 차단 패턴이 실제 경로에 맞지 않는다.
	const odd = '/work/talks (2026) {a,b}';
	const c: ContentPaths = {
		root: odd,
		scenes: `${odd}/scenes`,
		themes: `${odd}/themes`,
		decks: `${odd}/decks`,
		media: `${odd}/media`,
		library: `${odd}/library`
	};
	// 내용 뿌리 전체를 허용해 두어도 차단 목록이 이긴다.
	const config = await clientConfig({ root: tmpdir(), server: { fs: { allow: [odd], deny: fsBoundary(hub, c).deny } } });
	for (const p of ['decks/demo/deck.json', 'media/manifest.jsonl', 'library/items/a.json'])
		expect(isFileLoadingAllowed(config, `${odd}/${p}`), p).toBe(false);
	expect(isFileLoadingAllowed(config, `${odd}/scenes/a/scene.ts`)).toBe(true);
	expect(isFileLoadingAllowed(config, `${odd}/scenes/a/decks/x.json`)).toBe(true);
});

describe('realpathGuard', () => {
	let tmp: string;
	let allowed: string;
	let middleware: Connect.NextHandleFunction;

	beforeEach(async () => {
		tmp = realpathSync(mkdtempSync(join(tmpdir(), 'ph-guard-')));
		allowed = join(tmp, 'allowed');
		mkdirSync(allowed);
		mkdirSync(join(tmp, 'outside'));
		writeFileSync(join(allowed, 'plain.txt'), 'ok');
		writeFileSync(join(allowed, '.env'), 'SECRET=1');
		writeFileSync(join(tmp, 'outside/secret.txt'), 'secret');
		symlinkSync(join(tmp, 'outside/secret.txt'), join(allowed, 'link-out.txt'));
		symlinkSync(join(tmp, 'outside/secret.txt'), join(allowed, 'sp ace.txt'));
		symlinkSync(join(allowed, '.env'), join(allowed, 'env-link'));

		// 실제 설정은 Vite가 만들고, 서버는 미들웨어를 받는 데까지만 흉내 낸다.
		const config = await clientConfig({ root: tmp, server: { fs: { allow: [allowed] } } });
		const fake = {
			config,
			environments: { client: { config } },
			middlewares: { use: (fn: Connect.NextHandleFunction) => (middleware = fn) }
		} as unknown as ViteDevServer;
		const hook = realpathGuard(tmp).configureServer;
		if (typeof hook !== 'function') throw new Error('configureServer 가 함수가 아니다');
		await hook.call({} as never, fake);
	});

	afterEach(() => rmSync(tmp, { recursive: true, force: true }));

	function request(url: string): { status: number; passed: boolean } {
		let passed = false;
		const res = { statusCode: 200, setHeader() {}, end() {} } as unknown as ServerResponse;
		middleware({ url } as IncomingMessage, res, () => (passed = true));
		return { status: res.statusCode, passed };
	}

	it('answers 403 for a symlinked path whose realpath fails isFileLoadingAllowed', () => {
		expect(request(`/@fs${allowed}/link-out.txt`)).toEqual({ status: 403, passed: false });
		// 링크가 허용 폴더 안의 .env 를 가리켜도 기본 차단 목록이 실제 경로에 걸린다
		expect(request(`/@fs${allowed}/env-link`)).toEqual({ status: 403, passed: false });
		// 뿌리 기준 주소, 퍼센트 풀기와 질의 떼기
		expect(request('/allowed/link-out.txt')).toEqual({ status: 403, passed: false });
		expect(request(`/@fs${encodeURI(`${allowed}/sp ace.txt`)}?import&t=1`)).toEqual({ status: 403, passed: false });
	});

	it('passes allowed and missing files to the next middleware', () => {
		expect(request(`/@fs${allowed}/plain.txt`)).toEqual({ status: 200, passed: true });
		expect(request('/allowed/plain.txt?raw')).toEqual({ status: 200, passed: true });
		expect(request(`/@fs${allowed}/missing.txt`)).toEqual({ status: 200, passed: true });
		expect(request('/@vite/client')).toEqual({ status: 200, passed: true });
	});
});
