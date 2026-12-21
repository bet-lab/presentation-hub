import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { checkLibraryMedia, readLibraryAt } from '../../src/apps/library.server.ts';
import {
	ENCODING, openMediaShelf, prepareReferenceMedia, readReferenceDocument, verifyReferenceMedia
} from '../../src/slices/media/index.server.ts';
import { measurePdf } from '../../src/slices/references/measure.server.ts';
import { extractPdf } from '../../src/slices/references/pdf.server.ts';
import { checkReference, formatReference, parseReference } from '../../src/slices/requests/index.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, listFiles, quietLog, tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { PROBE_IMAGE, PROBE_VIDEO } from '../helpers/media.ts';

const contentRoot = join(HUB, 'examples/content');
const roots = { contentRoot, hubRoot: HUB };
const ports = { readCheckout };
const mediaPath = (hash: string) => hash.slice(0, 2) + '/' + hash;
const sha = (ref: string) => ref.slice('media:'.length);
const readMedia = (ref: string) => readFile(join(contentRoot, 'media/objects', mediaPath(sha(ref))));
const pdfFile = join(HUB, 'scripts/examples/library/cellular-automata.pdf');

async function library() {
	const result = await readLibraryAt(contentRoot);
	if (!result.ok) throw new Error(JSON.stringify(result.issues));
	return result.value;
}

it('공개 예제의 읽기 순서와 참조가 돌아오고, 모든 공개 매체가 체크아웃에서 열린다', async () => {
	const value = await library();
	const [set] = value.sets;
	expect(set.id).toBe('reading-patterns');
	expect(set.members.map(({ item, piece }) => formatReference({ item, ...(piece && { piece }) }))).toEqual([
		'item:deck-cellular-automata/page-4', 'item:site-cellular-patterns', 'item:effect-life',
		'item:taste-rule-30/generations', 'item:asset-rule-90'
	]);
	expect(value.statements.map(({ basis, state }) => [basis, state])).toEqual([['guess', 'open'], ['said', 'confirmed']]);
	expect(value.reasons.like).toContain('읽기 순서');
	expect(value.reasons.dislike).toContain('가독성');

	const references = { sets: [set.id], items: value.targets, themes: [] };
	for (const text of [
		'set:reading-patterns', 'item:deck-cellular-automata/page-4', 'item:deck-cellular-automata/chart',
		'item:taste-rule-30/neighborhood', 'item:taste-rule-30/generations'
	]) {
		const target = parseReference(text);
		expect(checkReference(target, references)).toBeNull();
		expect(formatReference(target)).toBe(text);
	}
	expect(checkReference(parseReference('item:deck-cellular-automata/page-5'), references)).not.toBeNull();

	const checked = await checkLibraryMedia(roots, ports);
	expect(checked).toMatchObject({ issues: [], unreadable: [], decks: 2, items: 5 });
	const legacy = [
		'9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc',
		'bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449',
		'fffa7f97b54be645c45ec17f6dc9815413e777d6950e68372ca0dfcf6de50946'
	];
	const wanted = [...new Set([...value.hashes, ...legacy])].map(mediaPath);
	const objects = await listFiles(join(contentRoot, 'media/objects'));
	expect(objects).toEqual(expect.arrayContaining(wanted));
	expect(await listFiles(join(contentRoot, 'media/meta'))).toEqual(
		expect.arrayContaining(wanted.map((path) => path + '.json'))
	);
	expect(objects).not.toContain(mediaPath(sha(PROBE_IMAGE)));
	expect(objects).not.toContain(mediaPath(sha(PROBE_VIDEO)));

	const effect = value.items.find((item) => item.kind === 'effect');
	const clip = effect?.detail?.recording;
	expect(clip).toBeDefined();
	if (!clip) throw new Error('영상이 없습니다.');
	const response = await openMediaShelf(roots, ports).serve(sha(clip), 'bytes=0-127');
	expect(response.status).toBe(206);
	expect(response.headers.get('content-type')).toBe('video/mp4');
	expect(Buffer.from(await response.arrayBuffer())).toEqual((await readMedia(clip)).subarray(0, 128));
});

it('공개 PDF를 기기 원본으로 들여 다시 재면 예제 쪽과 계측을 되찾는다', async () => {
	const value = await library();
	const item = value.items.find((item) => item.kind === 'deck' && item.id === 'deck-cellular-automata');
	if (item?.kind !== 'deck' || !item.detail) throw new Error('덱을 읽지 못했습니다.');
	expect(item.detail.pdf).toBeUndefined();
	expect(item.detail.extraction).toBeUndefined();

	const original = await readFile(pdfFile);
	const extracted = await extractPdf(original);
	const extraction = Buffer.from(JSON.stringify(extracted.extraction));
	const tmp = await tempDir('ph-public-library-');
	try {
		await gitIn(tmp.dir)('init', '-b', 'experiment');
		const plan = await prepareReferenceMedia({
			contentDir: tmp.dir, hubRoot: HUB, encoding: ENCODING,
			inputs: [{ name: 'cellular-automata.pdf', bytes: original }, { name: 'pages.json', bytes: extraction }]
		}, { ...ports, report: quietLog });
		await verifyReferenceMedia(tmp.dir, plan, readCheckout);
		for (const { path, text } of plan.files) {
			const file = join(tmp.dir, path);
			await mkdir(dirname(file), { recursive: true });
			await writeFile(file, text);
		}
		const [source, sourcePages] = await Promise.all(plan.added.map(({ ref }) =>
			readReferenceDocument(tmp.dir, ref, readCheckout)));
		expect(source.type).toBe('application/pdf');
		expect(Buffer.from(source.bytes)).toEqual(original);
		expect(sourcePages.type).toBe('application/json');
		expect(Buffer.from(sourcePages.bytes)).toEqual(extraction);

		const extractedAgain = await extractPdf(source.bytes);
		const measured = await measurePdf(extractedAgain);
		expect(item.detail.pages).toHaveLength(4);
		expect(item.detail.measurements).toEqual(measured.measurements);
		expect(measured.measurements).toMatchObject({
			palette: expect.arrayContaining([{ role: 'background', color: expect.objectContaining({ value: '#ffffff' }),
				share: expect.objectContaining({ source: 'pdf' }) }]),
			type: expect.arrayContaining([expect.objectContaining({ role: 'title', size: { value: 56, spread: 0, source: 'pdf' } })]),
			layout: { margins: { left: { value: 88, spread: 0, source: 'pdf' } }, title: { x: { value: 88, spread: 0, source: 'pdf' } } },
			chart: { lines: [{ value: '#0072b2', spread: 0, source: 'pdf' }, { value: '#ae4b12', spread: 0, source: 'pdf' }] }
		});
		for (const [i, page] of item.detail.pages.entries()) {
			expect(page).toMatchObject(measured.pages[i]);
			expect(page.text).toBe(extractedAgain.extraction.pages[i].texts.map(({ text }) => text).join(' '));
			if (!page.overlay) throw new Error('쪽의 계측 확인 그림이 없습니다.');
			for (const ref of [page.image, page.overlay]) {
				const { width, height, format } = await sharp(await readMedia(ref)).metadata();
				expect([width, height, format]).toEqual([1280, 720, 'png']);
			}
		}
		expect(item.detail.pages[3].text).toContain('세대마다 켜진 칸을 센다');
	} finally {
		await tmp.cleanup();
	}
});
