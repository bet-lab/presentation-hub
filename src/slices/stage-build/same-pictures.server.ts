/**
 * 반영할 때 장면 코드만 달라진 구간을 앞뒤로 그려 견준다. 두 커밋의 장면만 담은 작은 세대를 임시 폴더에 짓고, 구간마다 그 구간만 담은
 * 견본 덱을 발표처럼 처음부터 끝까지 넘겨 본다. 여기서 막히거나 시간이 모자라면 같다고 하지 않는다. 던지지 않는다.
 */
import { captureMedia, startCaptureServer, type CaptureServer } from '../../platform/capture-server.server.ts';
import { addLap, lap } from '../../platform/laps.server.ts';
import type { JsonValue } from './generation.values.ts';
import { sceneMetasOf, type BuiltGenerationJson, type SceneMetaListJson } from './generation.wire.ts';
import { withPinnedGeneration } from './pinned-generation.server.ts';
import { playerDocument } from './serve.server.ts';

/** 작은 세대를 짓고 그리기를 마칠 때까지와, 그 가운데 그리는 시간. 반영하는 동안 다른 저장이 기다리므로 넘기면 끊는다 */
const LIMITS = { totalMs: 40_000, drawingMs: 30_000 };

type Segment = {
	id: string; beats: readonly { auto?: unknown; notes?: unknown }[];
	enter?: { kind: string }; notes?: unknown; takes?: unknown; part?: unknown;
};
type Deck = { theme: string; canvas: { w: number; h: number }; segments: readonly Segment[] };
/** 그려서 견줄 구간 하나. before 와 after 는 그 구간을 그릴, 커밋에 묶은 장면의 이름이다 */
type Pair = { deck: Deck; segment: string; before: string; after: string };
type Settings = {
	hubRoot: string; contentRoot: string; testResources: boolean;
	/** 시험만 바꾼다 */
	limits?: { totalMs: number; drawingMs: number };
};
/** timeline 의 expandDeck. dur 는 앞 정지 자리에서 그 자리로 오는 시간(ms)이다 */
type ExpandDeck = (deck: JsonValue, scenes: SceneMetaListJson) => { stops: { dur: number }[] } | { errors: { message: string }[] };
/**
 * capture 의 samePlaybacks. 두 문서를 나란히 넘기며 화면이 모두 같은지 본다. moves 는 이동마다의 시간(ms)이다. 그려 보지 못했거나 over 가
 * 울릴 때까지 마치지 못한 것은 null 이다
 */
type SamePlaybacks = (inputs: readonly {
	canvas: { w: number; h: number };
	looks: readonly [{ capture: string; present: string }, { capture: string; present: string }];
	moves: readonly number[];
}[], over: AbortSignal) => Promise<(boolean | null)[]>;
type Ports = {
	expandDeck: ExpandDeck;
	samePlaybacks: SamePlaybacks;
	serveMedia(sha: string, range: string | null): Promise<Response>;
};

/** 빈 장 사이에서도 덱에서와 똑같이 흐르는 전환. 이웃 장의 물체를 잇는 것(morph, continue)과 모르는 이름은 다시 만들 수 없다 */
const PLAIN_ENTERS = ['cut', 'fade', 'crossfade', 'push', 'zoom'];

/** 구간과 그 다음 구간이 덱에서처럼 넘어가는지. 저절로 넘어가는 자리는 누르는 때에 따라 모습이 달라지므로 넘겨 보지 않는다 */
const isPlain = ({ beats, enter }: Segment, next: Segment | undefined): boolean =>
	beats.every(({ auto }) => auto === undefined) && [enter, next?.enter].every((one) => one === undefined || PLAIN_ENTERS.includes(one.kind));

/** 구간을 빈 두 장 사이에 끼운 덱. 들어올 때는 구간의 전환, 나갈 때는 다음 구간의 전환을 쓴다. 앞뒤에서 같은 노트와 버전은 뺀다 */
function sampleDeck(deck: Deck, segment: Segment, next: Segment | undefined, scene: string, version: number) {
	const blank = (id: string) => ({ id, scene: 'section', sceneVersion: version, seed: 1, props: { title: ' ' }, beats: [] });
	const beats = segment.beats.map((beat) => ({ ...beat, notes: undefined }));
	const look = { ...segment, id: 'look', scene, beats, notes: undefined, takes: undefined, part: undefined };
	return { ...deck, id: 'same-picture', title: '앞뒤 모습', segments: [blank('lead'), look, { ...blank('tail'), enter: next?.enter }] };
}

/** texts 는 앞뒤 견본 덱의 글이고 moves 는 이동마다의 시간(ms)이다 */
type Sample = { canvas: Deck['canvas']; texts: [string, string]; moves: number[] };

/** 빈 장 사이에서 덱에서처럼 넘길 수 없거나, 그림에 나오지 않는 메타(칸·판·잇는 자리)가 다르거나, 세대에 없는 것을 쓰면 null 이다 */
function sampleOf(
	{ deck, segment, before, after }: Pair, metas: SceneMetaListJson, themes: readonly string[], expandDeck: ExpandDeck
): Sample | null {
	const metaOf = (name: string) => metas.scenes.find(({ id }) => id === name);
	const at = deck.segments.findIndex(({ id }) => id === segment);
	const [used, next] = [deck.segments[at], deck.segments[at + 1]];
	const [was, now, blank] = [before, after, 'section'].map(metaOf);
	if (at < 0 || !used || !isPlain(used, next) || !was || !now || !blank || !themes.includes(deck.theme)) return null;
	if (JSON.stringify({ ...was, id: '' }) !== JSON.stringify({ ...now, id: '' }) || now.anchors.length) return null;
	const textOf = (scene: string) => JSON.stringify(sampleDeck(deck, used, next, scene, blank.version));
	const texts: Sample['texts'] = [textOf(before), textOf(after)];
	const plan = expandDeck(JSON.parse(texts[1]), metas);
	if ('errors' in plan) throw new Error('견본 덱을 펴지 못했습니다: ' + plan.errors.map(({ message }) => message).join(' '));
	return { canvas: deck.canvas, texts, moves: plan.stops.slice(1).map(({ dur }) => dur) };
}

/** 견본의 문서를 촬영 서버에 올리고 넘겨 본다 */
async function draw(
	samples: readonly Sample[], generation: BuiltGenerationJson, server: CaptureServer, samePlaybacks: SamePlaybacks, over: AbortSignal
): Promise<(boolean | null)[]> {
	const look = async (text: string) => {
		const address = async (mode: 'capture' | 'present') => server.add(await playerDocument({
			generation, mode, opened: { ok: true, deck: JSON.parse(text), warnings: [] }, derived: []
		}));
		return { capture: await address('capture'), present: await address('present') };
	};
	const inputs: Parameters<SamePlaybacks>[0][number][] = [];
	for (const { canvas, texts: [before, after], moves } of samples) {
		if (over.aborted) return samples.map(() => null);
		inputs.push({ canvas, looks: [await look(before), await look(after)], moves });
	}
	return samePlaybacks(inputs, over);
}

/** commit 은 합친 뒤의 커밋이다. 테마와 패키지는 거기서 읽는다. 앞 모습도 반영한 뒤에는 그 테마와 패키지로 그려진다 */
export function createSamePictures(settings: Settings, { expandDeck, samePlaybacks, serveMedia }: Ports) {
	const { limits = LIMITS, ...roots } = settings;
	return async (commit: string, pairs: readonly Pair[]): Promise<boolean[]> => {
		const over = AbortSignal.timeout(limits.totalMs);
		const scenes = [...new Set(pairs.flatMap(({ before, after }) => [before, after]))];
		const from = performance.now();
		try {
			return await withPinnedGeneration({ ...roots, commit, scenes, signal: over }, async (generation) => {
				addLap('redraw-build', performance.now() - from);
				const [metas, themes] = [sceneMetasOf({ generation, lastBuild: null }), Object.keys(generation.manifest.themes)];
				const samples = pairs.map((pair) => sampleOf(pair, metas, themes, expandDeck));
				// 값이 같은 구간은 여러 덱에 있어도 한 번만 그린다
				const keyOf = ({ texts }: Sample) => texts.join('\n');
				const unique = new Map(samples.flatMap((sample) => (sample ? [[keyOf(sample), sample]] : [])));
				if (!unique.size) return pairs.map(() => false);
				const server = await startCaptureServer({
					generationDir: generation.dir, generationId: generation.manifest.id, serveMedia: captureMedia(serveMedia)
				});
				try {
					const until = AbortSignal.any([over, AbortSignal.timeout(limits.drawingMs)]);
					const answers = await lap('redraw', () => draw([...unique.values()], generation, server, samePlaybacks, until));
					const unseen = answers.filter((answer) => answer === null).length;
					if (unseen) console.error(`앞뒤 모습을 그려서 견줄 ${unique.size}짝 가운데 ${unseen}짝을 끝까지 보지 못해 달라진 것으로 봅니다.`);
					const same = new Set([...unique.keys()].filter((_, index) => answers[index] === true));
					return samples.map((sample) => sample !== null && same.has(keyOf(sample)));
				} finally {
					await server.close();
				}
			});
		} catch (cause) {
			console.error('앞뒤 모습을 그려서 견주지 못해 달라진 것으로 봅니다:', over.aborted ? '시간이 모자랍니다.' : cause);
			return pairs.map(() => false);
		}
	};
}
