/** 빌드한 명령과 로컬 허브를 직접 실행해 작업 사본의 원문, 커밋, 매체와 라이브 반영을 대조한다. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { readLibraryAt } from '../../src/apps/library.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { run } from '../helpers/hub-commands.ts';
import { startHub } from '../helpers/hub.ts';

/** 내용과 기기 저장소는 시험마다 비어 있다. 작업 사본은 try의 출력에서만 찾는다. */
async function fixture() {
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
	async function collect(code: number, action: string, ...args: string[]) {
		const before = (await trial('rev-parse', 'HEAD')).trim();
		const result = await run('pnpm', ['--dir', HUB, 'ref:' + action, ...args], root);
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
		const id = /^항목 ([a-z0-9-]+)$/m.exec(result.output)?.[1];
		if (!id) throw new Error(result.output);
		return id;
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
	return { root, dir, live, object, collect, land, hubCli, trial, server: hub.url };
}

/** 스키마 검사에 성공한 항목만 쓴다. */
async function item(root: string, id: string) {
	const result = await readLibraryAt(root);
	if (!result.ok) throw new Error(JSON.stringify(result.issues));
	const found = result.value.items.find((entry) => entry.id === id);
	if (!found) throw new Error('저장된 항목이 없다.');
	return found;
}

/** 프레임률이 알려진 원본을 잘랐을 때 초 단위 길이를 읽는다. */
function duration(file: string) {
	return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]));
}

/** 쪽 비율과 글 유무가 다른 두 쪽을 만들고 원본 파일과 독립적으로 해시를 계산한다. */
async function makePdf(file: string) {
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.HelveticaBold);
	doc.addPage([640, 360]).drawText('Orbit', { font, size: 24, x: 42, y: 270 });
	doc.addPage([400, 300]).drawRectangle({ x: 30, y: 50, width: 200, height: 80, color: rgb(0, 0.5, 1) });
	const bytes = await doc.save();
	await writeFile(file, bytes);
	return 'media:' + createHash('sha256').update(bytes).digest('hex');
}

describe('참고 모으기 명령', { timeout: 120_000 }, () => {
	it('승인 직후 종료한 깨끗한 사본에서 중단과 훼손을 구별하고 원본 없이 한 번만 재개한다', async () => {
		const { root, dir, trial, hubCli, land, server, object } = await fixture();
		const source = join(dir, 'Original.pdf');
		const pdf = await makePdf(source);
		const before = (await trial('rev-parse', 'HEAD')).trim();
		const stop = join(dir, 'stop.mjs');
		// 실제 CLI 프로세스에서 승인 응답의 헤더만 받고, 첫 파일을 놓기 전에 종료한다.
		await writeFile(stop, `
			import { subscribe } from 'node:diagnostics_channel';
			let count = 0;
			subscribe('undici:request:headers', ({ request, response }) => {
				if (request.path === '/api/hub/collect' && response.statusCode === 200 && ++count === 2) process.exit(89);
			});
		`);
		const interrupted = await run(process.execPath, [
			'--import', pathToFileURL(stop).href, join(HUB, 'build/ref.js'), 'deck', source
		], root);
		expect(interrupted.code, interrupted.output).toBe(89);
		await unlink(source);
		expect(await trial('status', '--porcelain')).toBe('');
		const admin = (await trial('rev-parse', '--absolute-git-dir')).trim();
		const journal = join(admin, 'hub-collect.json');
		const raw = await readFile(journal, 'utf8');
		const { token } = JSON.parse(raw);
		const pending = await hubCli(root, 'status');
		expect(pending).toContain('중단된 수집');
		expect(pending).toContain('HEAD ' + before);
		expect(pending).toContain('ref:deck --resume --server ' + server);
		expect(pending).not.toContain('저장됨');
		expect(pending).not.toContain(token);
		expect(pending).not.toContain(source);
		for (const file of [journal, join(admin, 'hub-collect-' + token)]) {
			const saved = await readFile(file);
			await writeFile(file, '{"untrusted":"ref:effect --resume"}');
			const broken = await hubCli(root, 'status');
			expect(broken).toContain('수집 기록을 확인할 수 없습니다');
			expect(broken).not.toMatch(/저장됨|--resume/);
			expect(await readFile(file, 'utf8')).toContain('untrusted');
			await writeFile(file, saved);
		}
		expect(await readFile(journal, 'utf8')).toBe(raw);
		expect(await trial('status', '--porcelain')).toBe('');
		const resume = () => run('pnpm', ['--dir', HUB, 'ref:deck', '--resume', '--server', server], root);
		const saved = await resume();
		expect(saved.code, saved.output).toBe(0);
		const head = (await trial('rev-parse', 'HEAD')).trim();
		expect(saved.output).toContain('HEAD ' + head);
		expect((await trial('rev-parse', 'HEAD^')).trim()).toBe(before);
		expect(await readLibraryAt(root)).toMatchObject({ ok: true, value: { items: [{ detail: { pdf } }] } });
		const after = await hubCli(root, 'status');
		expect(after).toContain('저장됨 · HEAD ' + head);
		expect(after).not.toMatch(/수집|--resume/);
		expect((await resume()).code).toBe(1);
		expect((await trial('rev-parse', 'HEAD')).trim()).toBe(head);
		// 복원도 승인한 문서 원본을 다시 검사한다. 기기 매체가 깨지면 보관본을 유지한다.
		const preview = await hubCli(dir, 'drop', 'museum', '--preview');
		const confirm = /--confirm ([0-9a-f]{64})/.exec(preview)?.[1];
		if (!confirm) throw new Error(preview);
		const dropped = await hubCli(dir, 'drop', 'museum', '--confirm', confirm);
		const archive = /hub restore (\S+) ([0-9a-f]+)/.exec(dropped);
		if (!archive) throw new Error(dropped);
		const [, ref, commit] = archive;
		const bytes = await readFile(object(pdf));
		await writeFile(object(pdf), Buffer.alloc(bytes.length));
		const refused = await run(process.execPath, [join(HUB, 'build/hub.js'), 'restore', ref, commit], dir);
		expect(refused.code).toBe(1);
		expect(refused.output).toContain('기기 매체');
		await writeFile(object(pdf), bytes);
		expect(await hubCli(dir, 'restore', ref, commit)).toContain(commit);
		expect(await hubCli(dir, 'try', 'museum')).toContain(commit);
		expect((await trial('rev-parse', 'HEAD^')).trim()).toBe(head);
		await land();
	});

	it('마지막 짧은 화면과 녹화를 보관하고 파일·주소로 자른 영상에 재생용과 포스터를 연결한다', async () => {
		const { root, dir, object, collect, land } = await fixture();
		const video = join(dir, 'two colors.mp4');
		execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=96x64:r=20:d=3',
			'-vf', "drawbox=c=blue:t=fill:enable='gte(t,1.5)'", '-c:v', 'libx264', '-threads', '2', video]);
		const bytes = await readFile(video);
		const server = createServer(({ url }, res) => {
			if (url === '/recording') res.writeHead(200, { 'content-type': 'video/mp4' }).end(bytes);
			else res.writeHead(200, { 'content-type': 'text/html' }).end(
				'<!doctype html><title>Observatory</title><style>body{margin:0;background:#132848}div{height:1440px}</style>' +
				'<div>Sky</div><footer style="height:71px;background:#aaff88"></footer>'
			);
		});
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');
		onTestFinished(() => { server.close(); });
		const address = server.address();
		if (!address || typeof address === 'string') throw new Error('합성 웹 주소 없음');
		const origin = 'http://127.0.0.1:' + address.port;
		expect(await collect(1, 'site', origin)).toContain('공개 네트워크');
		vi.stubEnv('HUB_TEST_REFERENCE_ORIGIN', origin);
		const site = await item(root, await collect(0, 'site', origin));
		if (site.kind !== 'site' || !site.detail?.captures || !site.detail.recording) throw new Error('사이트의 매체가 없다.');
		expect(site.title).toBe('Observatory');
		const heights = await Promise.all(site.detail.captures.map((ref) => sharp(object(ref)).metadata().then((info) => info.height)));
		expect(heights).toEqual([720, 720, 71]);
		expect(duration(object(site.detail.recording))).toBeCloseTo(1 + (1 + Math.ceil(791 / 48)) / 24, 2);

		for (const input of [relative(root, video), origin + '/recording']) {
			const cut = await item(root, await collect(0, 'effect', input, '--from', '0.75', '--to', '2.25'));
			if (cut.kind !== 'effect' || !cut.detail?.recording) throw new Error('저장한 녹화가 없다.');
			expect(cut.url).toBe(input.startsWith('http:') ? input : undefined);
			expect(cut.detail.clip).toEqual({ from: 0.75, to: 2.25 });
			const file = object(cut.detail.recording);
			expect(duration(file)).toBeCloseTo(1.5, 2);
			for (const [time, channel] of [['0', 0], ['1.4', 2]] as const) {
				const frame = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ss', time, '-vf', 'scale=1:1',
					'-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-threads', '1', 'pipe:1']);
				expect(frame[channel]).toBeGreaterThan(235);
			}
			const relations = await readdir(join(root, 'media/derived', cut.detail.recording.slice(6)));
			expect(relations.map((file) => file.split('.')[0]).sort()).toEqual(['play', 'poster']);
		}
		for (const [from, to] of [['2', '1'], ['NaN', '2'], ['0', '3.01']]) {
			await collect(1, 'effect', video, '--from', from, '--to', to);
		}
		await land();
	});

	it('원본 파일을 지워도 해시로 다시 재고 판정과 메모를 남긴다. 잘못된 입력은 작업 파일을 바꾸지 않는다', async () => {
		const { root, dir, live, object, collect, hubCli, land, trial } = await fixture();
		const file = join(dir, 'Report 2026.pdf');
		const pdf = await makePdf(file);
		// 실제 라이브 루트를 명시해도 직접 쓸 수 없다.
		await collect(1, 'deck', file, '--checkout', live);
		const id = await collect(0, 'deck', relative(root, file));
		const initial = await trial('rev-parse', 'HEAD');
		const again = await run(process.execPath, [join(HUB, 'build/ref.js'), 'deck', '--item', id], root);
		expect(again.code, again.output).toBe(0);
		expect(await trial('rev-parse', 'HEAD')).toBe(initial);
		expect(again.output).toContain('HEAD ' + initial.trim());
		const deck = await item(root, id);
		if (deck.kind !== 'deck' || !deck.detail?.extraction) throw new Error('추출 정보가 없다.');
		const { detail } = deck;
		expect(detail.pdf).toBe(pdf);
		expect(detail.pages).toMatchObject([
			{ width: 1280, height: 720, text: 'Orbit', characters: { value: 5, source: 'pdf' } },
			{ width: 1280, height: 960, text: '', imageArea: { source: 'image' } }
		]);
		for (const page of detail.pages) {
			if (!page.overlay) throw new Error('확인 그림이 없다.');
			for (const ref of [page.image, page.overlay]) {
				expect(await sharp(object(ref)).metadata()).toMatchObject({ width: 1280, height: page.height, format: 'png' });
			}
		}
		const extraction = JSON.parse(await readFile(object(deck.detail.extraction), 'utf8'));
		expect(extraction).toMatchObject({ v: 1, pages: [
			{ page: 1, texts: [{ text: 'Orbit', size: 48 }] }, { page: 2, texts: [] }
		] });
		const path = join(root, 'library/items', id + '.json');
		const edits = {
			title: '밤하늘', favorite: true, marks: { like: false, note: '색이 진하다' }, notes: '별자리', tags: ['sky'],
			rights: { note: '직접 제작', license: 'CC0' }, collected: deck.collected
		};
		const manual = { source: 'manual', spread: 0, value: 63 };
		await writeFile(path, JSON.stringify({
			...deck, ...edits, detail: {
				...detail, maker: '관측소',
				pages: [{ ...detail.pages[0], text: '잘못된 글', note: '표지' }, { ...detail.pages[1], imageArea: manual, note: '둘째 쪽' }],
				measurements: { type: [{ role: 'display', size: manual }] }
			}
		}));
		await hubCli(root, 'save');
		await unlink(file);
		expect(await collect(0, 'deck', '--item', id)).toBe(id);
		const measured = await item(root, id);
		expect(measured).toMatchObject({ ...edits, id, detail: {
			pdf, maker: '관측소', pages: [{ text: 'Orbit', note: '표지' }, { note: '둘째 쪽', imageArea: manual }],
			measurements: { type: expect.arrayContaining([
				expect.objectContaining({ size: { value: 48, spread: 0, source: 'pdf' } }),
				expect.objectContaining({ role: 'display', size: manual })
			]) }
		} });
		const saved = await readFile(path);
		const head = await trial('rev-parse', 'HEAD');
		const stored = await readFile(object(pdf));
		await writeFile(object(pdf), Buffer.alloc(stored.length));
		try {
			await collect(1, 'deck', '--item', id);
		} finally {
			await writeFile(object(pdf), stored);
		}
		await writeFile(file, 'not a PDF');
		await collect(1, 'deck', file);
		await collect(1, 'deck', '--item', 'deck-no-such-item');
		await collect(1, 'deck', '--item', id, file);
		await collect(1, 'deck', '--item', id, '--resume');
		expect(await collect(1, 'deck', '--resume')).toContain('이어 갈 수집 기록이 없습니다');
		expect(await trial('rev-parse', 'HEAD')).toBe(head);
		expect(await readFile(path)).toEqual(saved);
		await land();
	});
});
