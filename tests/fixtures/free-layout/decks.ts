/** Isolated decks using the approved layout B and color-coded video for a visible seek oracle. */
import { createHash } from 'node:crypto';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { FIXTURE_CONTENT, HUB } from '../../helpers/build.ts';
import { deckJson, putDeck } from '../../helpers/decks.ts';
import { PROBE_VIDEO } from '../../helpers/media.ts';
import layout from './B.json' with { type: 'json' };

export const SCENE = 'free-layout';
export const TITLE = '한 줄짜리 규칙, 끝없는 변화';
export const ARRIVALS = [
	'규칙 30은 왼쪽에 줄무늬, 오른쪽에 불규칙한 무늬를 만든다.',
	'생명 게임의 2차원 격자',
	/위아래 이웃도 살피면서\s+평면의 무늬가 바뀐다./
] as const;
export const IMAGE_ALT = '왼쪽은 줄무늬, 오른쪽은 불규칙한 파란 삼각형 무늬';
export const SOURCE = 'S. Wolfram, Statistical Mechanics of Cellular Automata (1983)';
export const VIDEO_SHA = PROBE_VIDEO.slice('media:'.length);
const original = layout.boxes.find((box) => box.kind === 'video');
if (!original?.src) throw new Error('B안의 영상이 없다');
export const ORIGINAL_SHA = original.src.slice('media:'.length);
export const MEDIA_MISSING = '0'.repeat(64);

const corners = [
	{ kind: 'shape', x: 1165, y: 640, width: 90, height: 20, rotation: 90, group: 0, appear: 1,
		shape: 'rect', fill: '--color-accent', stroke: '--color-accent' },
	{ kind: 'shape', x: 1190, y: 630, width: 40, height: 40, rotation: 0, group: 0, appear: 2,
		shape: 'ellipse', fill: '--color-text-primary', stroke: '--color-text-primary' }
];
const boxes = layout.boxes.map((box) => box.kind === 'video' ? { ...box, src: PROBE_VIDEO } : box);
const segment = { scene: SCENE, sceneVersion: 3, seed: 1, source: SOURCE, part: 'rules', props: { boxes: [...boxes, ...corners] } };
const segments = [
	{ ...segment, id: 'whole', beats: [{ at: 0.17, dur: 500 }, { at: 0.83, dur: 2000 }, { at: 1, dur: 1000 }] },
	{ ...segment, id: 'slice', range: [0.42, 0.97], beats: [{ at: 0.57, dur: 0 }, { at: 0.91, dur: 0 }, { at: 0.97, dur: 0 }] }
];

/** The opaque half of the cut-out picture. It differs from the shape behind it and from the surface color. */
export const SUBJECT = [90, 160, 60] as const;

/** A 2:1 picture with the background cut out: the left half is transparent and the right half is one color. */
function cutout(): Buffer {
	const picture = new PNG({ width: 200, height: 100 });
	for (let y = 0; y < picture.height; y++) {
		for (let x = picture.width / 2; x < picture.width; x++) {
			picture.data.set([...SUBJECT, 255], (y * picture.width + x) * 4);
		}
	}
	return PNG.sync.write(picture);
}

/** Installs layout decks and failure inputs in the temporary content root. */
export async function writeLayoutDecks(root: string): Promise<void> {
	const examples = join(HUB, 'examples/content');
	for (const file of ['package.json', 'pnpm-lock.yaml', 'media']) await cp(join(examples, file), join(root, file), { recursive: true });
	const head = VIDEO_SHA.slice(0, 2);
	for (const [area, ext] of [['meta', '.json'], ['objects', '']] as const) {
		const dir = join(root, 'media', area, head);
		await mkdir(dir, { recursive: true });
		await cp(join(FIXTURE_CONTENT, 'media', area, head, VIDEO_SHA + ext), join(dir, VIDEO_SHA + ext));
	}
	for (const h of [720, 800] as const) {
		const id = `layout-${h}`;
		await putDeck(root, id, JSON.stringify({
			v: 1, id, title: TITLE, canvas: { w: 1280, h }, theme: 'default', pageFrame: true, segments
		}));
	}

	// Print the authored video. The saturated seek probe exercises the screen paths.
	await putDeck(root, 'layout-pdf', JSON.stringify({
		v: 1, id: 'layout-pdf', title: TITLE, canvas: { w: 1280, h: 720 }, theme: 'default', pageFrame: true,
		segments: segments.map((item) => ({ ...item, props: { boxes: [...layout.boxes, ...corners] } }))
	}));

	// 같은 구간에서 하나는 바로 보이고 다음 하나는 첫 멈춤점에 나타난다.
	for (const count of [2, 4]) {
		const id = 'repeat-' + count;
		const clips = Array.from({ length: count }, (_, i) => ({ ...original, x: 50 + 240 * i, width: 220, appear: i % 2 }));
		await putDeck(root, id, deckJson({ id, title: TITLE, segments: [{ ...segments[0], props: { boxes: clips } }] }));
	}

	// A shape behind each medium fills the same box. Both boxes are taller than their media, so empty bands remain.
	const picture = cutout();
	const sha = createHash('sha256').update(picture).digest('hex');
	await mkdir(join(root, 'media/meta', sha.slice(0, 2)), { recursive: true });
	await mkdir(join(root, 'media/objects', sha.slice(0, 2)), { recursive: true });
	await writeFile(join(root, 'media/meta', sha.slice(0, 2), sha + '.json'), JSON.stringify({ sha256: sha, size: picture.length, type: 'image/png' }));
	await writeFile(join(root, 'media/objects', sha.slice(0, 2), sha), picture);
	const layered = [
		{ x: 100, y: 100, width: 400, height: 300, kind: 'image', src: `media:${sha}`, alt: 'cut-out picture' },
		{ x: 700, y: 100, width: 400, height: 400, kind: 'video', src: PROBE_VIDEO, alt: 'video' }
	].flatMap(({ kind, src, alt, ...place }) => [
		{ kind: 'shape', ...place, rotation: 0, group: 0, appear: 0, shape: 'rect', fill: '--color-accent', stroke: '--color-accent' },
		{ kind, ...place, rotation: 0, group: 0, appear: 0, src, alt, ...(kind === 'image' ? { fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 } : {}) }
	]);
	await putDeck(root, 'see-through', deckJson({
		id: 'see-through', title: TITLE, segments: [{ id: 'layered', scene: SCENE, sceneVersion: 3, seed: 1, beats: [], props: { boxes: layered } }]
	}));

	const imageBoxes = boxes.map((box) => box.kind === 'image' ? { ...box, src: `media:${MEDIA_MISSING}` } : box);
	const badFields = boxes.map((box) => box.kind === 'image' ? { ...box, width: 0 } : box);
	for (const [id, items] of [['missing-image', imageBoxes], ['invalid-box', badFields]] as const) {
		await putDeck(root, id, deckJson({
			id, title: TITLE,
			segments: [{ ...segments[0], id, props: { boxes: items } }]
		}));
	}
}
