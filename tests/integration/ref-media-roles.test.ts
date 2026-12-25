import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { syncPorts } from '../../src/apps/hub-server/sync-media.server.ts';
import { collectReferences } from '../../src/slices/content-landing/index.server.ts';
import { ENCODING, prepareReferenceMedia } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, quietLog } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { run } from '../helpers/hub-commands.ts';
import { item, referenceFixture } from '../helpers/reference-commands.ts';

const site = {
	v: 1, kind: 'site', id: 'site-day', title: '낮', tags: [], rights: { note: '직접 제작' },
	collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' }
};
const path = 'library/items/site-day.json';
const hub = join(HUB, 'build/hub.js');

it('한 해시를 여러 용도로 쓴 판의 잘못된 칸을 모두 짚고 반영을 거절하며, 보관본은 원문대로 되살려 같은 칸을 짚는다', { timeout: 120_000 }, async () => {
	const { root, live, server, dir, collect, hubCli } = await referenceFixture();
	const git = gitIn(live);
	const id = await collect(0, 'deck', join(HUB, 'scripts/examples/library/cellular-automata.pdf'));
	const deck = await item(root, id);
	if (deck.kind !== 'deck' || !deck.detail?.pdf || !deck.detail.extraction) throw new Error('문서가 없다.');
	const { pdf, extraction, pages } = deck.detail;
	const { image } = pages[0];
	const deckPath = `library/items/${id}.json`;
	await writeFile(join(root, deckPath), JSON.stringify({
		...deck, detail: { pdf: image, extraction: image, pages: [{ image: pdf, overlay: extraction }, { image }] }
	}));
	await writeFile(join(root, path), JSON.stringify({
		...site, media: [image, pdf], detail: { recording: image, captures: [image, pdf] }
	}));
	await hubCli(root, 'save');
	async function current() {
		const { generation } = await (await fetch(server + '/decks.json')).json();
		expect(generation).toMatch(/^[0-9a-f]{16}$/);
		return {
			generation, head: await git('rev-parse', 'HEAD'), index: await git('ls-files', '-s'),
			status: await git('status', '--porcelain'), item: (await fetch(server + '/api/library/items/' + id)).status
		};
	}
	const before = await current();
	expect(before.item).toBe(404);
	/** 용도가 맞는 칸은 짚지 않고, 검사하는 동안 라이브의 판과 파일도 그대로다. */
	async function rejects(action: string) {
		const result = await run(process.execPath, [hub, action], root);
		expect(result.code, result.output).toBe(1);
		for (const at of ['pdf', 'extraction', 'pages/0/image', 'pages/0/overlay']) {
			expect(result.output).toContain('[media-format] ' + deckPath + '#/detail/' + at);
		}
		expect(result.output).toContain(path + '#/detail/recording');
		expect(result.output).toContain(path + '#/detail/captures/1');
		expect(result.output).not.toMatch(/captures\/0|pages\/1\/image/);
		expect(await current()).toEqual(before);
	}
	await rejects('check');
	await rejects('land');
	const preview = await hubCli(dir, 'drop', 'museum', '--preview');
	const confirm = /--confirm ([0-9a-f]{64})/.exec(preview)?.[1];
	if (!confirm) throw new Error(preview);
	const dropped = await hubCli(dir, 'drop', 'museum', '--confirm', confirm);
	const archive = /hub restore (\S+) ([0-9a-f]+)/.exec(dropped);
	if (!archive) throw new Error(dropped);
	const [, ref, commit] = archive;
	// 보관본은 고칠 수 없다. 원문대로 되살리고, 고칠 칸은 되살린 사본의 검사가 알린다.
	await hubCli(dir, 'restore', ref, commit);
	expect((await git('rev-parse', ref)).trim()).toBe(commit);
	await hubCli(dir, 'try', 'museum');
	await rejects('check');
});

it('수집할 새 그림과 이전 그림의 녹화 겸용을 저장 전에 막고 공유·동기화도 거절한다', async () => {
	const { root, server, trial, land } = await referenceFixture();
	const options = { cwd: root, env: process.env, server };
	const bytes = await sharp({ create: { width: 20, height: 30, channels: 3, background: 'red' } }).png().toBuffer();
	const media = await prepareReferenceMedia({
		contentDir: root, hubRoot: HUB, inputs: [{ name: 'cover.png', bytes }], encoding: ENCODING
	}, { readCheckout, report: quietLog });
	const ref = media.added[0].ref;
	const picture = { ...site, media: [ref], detail: { captures: [ref] } };
	const good = { path, text: JSON.stringify(picture) };
	const bad = { path, text: JSON.stringify({ ...picture, detail: { ...picture.detail, recording: ref } }) };
	const initial = await trial('rev-parse', 'HEAD');
	await expect(collectReferences(options, async () => ({ files: [bad], media }))).rejects.toThrow();
	expect(await trial('rev-parse', 'HEAD')).toBe(initial);
	expect(await trial('status', '--porcelain')).toBe('');
	const saved = await collectReferences(options, async () => ({ files: [good], media }));
	await expect(collectReferences(options, async () => ({ files: [{ ...bad, replace: true }] }))).rejects.toThrow();
	expect((await trial('rev-parse', 'HEAD')).trim()).toBe(saved.commit);
	expect(await trial('status', '--porcelain')).toBe('');
	const metadata = media.files.map(({ path, text }) => ({ path, bytes: Buffer.from(text), mode: '100644' }));
	const sync = syncPorts({}, { contentRoot: root, hubRoot: HUB });
	const plan = (text: string) => sync.media.plan(metadata, [{ path, bytes: Buffer.from(text), mode: '100644' }], [], [], new Map());
	expect(() => plan(bad.text)).toThrow(path + '#/detail/recording');
	expect(plan(good.text)).toContainEqual(expect.objectContaining({ sha256: ref.slice(6), type: 'image/png' }));
	await land();
});
