import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import type { BakeSelectionJson } from './auto-bake.wire.ts';
import type { BakePorts } from './bake-command.server.ts';
import { bakeInputHashes } from './bake-sources.server.ts';
import { sceneMetasOf, type DerivedMediaJson, type GenerationsJson } from './generation.wire.ts';

export type OpenedInput = Awaited<ReturnType<BakePorts['openDeck']>>;
type Uses = BakeSelectionJson['media'];
export type InputPorts = Pick<BakePorts, 'openDeck'> & {
	candidates(uses: Uses): Promise<string[]>;
	select(uses: Uses): Promise<BakeSelectionJson>;
	derived(uses: Uses): Promise<DerivedMediaJson>;
	verified(hash: string): Promise<boolean>;
};
export type LiveInput = {
	input: string;
	/** 발표 문서도 입력 판을 계산할 때의 표로 그린다. 그 사이 바뀐 관계 파일을 다시 읽지 않는다. */
	derived: DerivedMediaJson;
	deckHash: string;
	mediaHash: string;
	scenes: string[];
	theme: string;
	render: string;
	media: string[];
	segmentIds: string[];
	canvas: { w: number; h: number };
	hasPlaceholder: boolean;
	stageFailed: boolean;
	state: 'checking' | 'empty' | 'failed';
};

const hash = (value: object): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// 같은 화면이라도 테마 주석을 담은 이전 출력은 복원하지 않는다.
const BAKE_OUTPUT_VERSION = 'theme-css-comments-v1';

/**
 * 매체 확인 도중 후보의 바이트나 선택 순서가 바뀌었는지 게시 직전까지 대조한다.
 * 관계는 파일 이름으로 정해지므로 해당 원본의 관계 폴더만 본다. 빠진 후보도 위치를 고정한다.
 */
export function mediaStamp(contentRoot: string, homes: readonly string[], hashes: readonly string[]): string {
	const paths = hashes.flatMap((hash) => [
		join(contentRoot, 'media/derived', hash),
		join(contentRoot, 'media/meta', hash.slice(0, 2), hash + '.json'),
		...homes.map((home) => join(home, hash.slice(0, 2), hash))
	]);
	return paths.map((path) => {
		const file = statSync(path, { bigint: true, throwIfNoEntry: false });
		return file && [file.dev, file.ino, file.mode, file.size, file.mtimeNs, file.ctimeNs].join(':');
	}).join('/');
}

/** 세대 전체의 id는 사본을 확인할 때만 쓴다. 무관한 장면·테마가 바뀌어도 이 서명은 같다. */
export function renderKey(current: GenerationsJson, deck: Pick<LiveInput, 'scenes' | 'theme'>): string {
	const signatures = current.generation?.manifest.signatures;
	const theme = signatures?.themes.find(([name]) => name === deck.theme)?.[1];
	const scenes = deck.scenes.map((id) => signatures?.scenes.find(([name]) => name === id)?.[1]);
	if (!signatures || !theme || scenes.includes(undefined)) return '';
	return hash([signatures.player, theme, scenes]);
}

/** 원본 참조와 관계 후보를 먼저 모은다. 바이트가 뒤늦게 생기거나 선택 도중 오류가 나도 다시 볼 수 있다. */
export async function readLiveInput(
	contentRoot: string, id: string, current: GenerationsJson, ports: InputPorts
): Promise<LiveInput | null> {
	const deck = await ports.openDeck({ contentRoot, id, scenes: sceneMetasOf(current) });
	return inputOf(deck, current, ports);
}

/** 발표 문서에 실을 덱으로 현재 출력 판까지 반영한 굽기 입력을 만든다. 다음에 저장된 덱을 다시 열지 않는다. */
export async function inputOf(
	{ opened, presenter, uses }: OpenedInput, current: GenerationsJson, ports: InputPorts
): Promise<LiveInput | null> {
	const metas = sceneMetasOf(current);
	if (!opened.ok || !presenter) return null;
	const { deck } = opened;
	const { theme, segments } = deck;
	const scenes = [...new Set(segments.map((segment) => segment.scene))];
	const render = renderKey(current, { scenes, theme });
	const segmentIds = presenter.stops.map(({ segment }) => {
		const owner = segments[segment];
		if (!owner) throw new Error('정지 자리에 해당하는 구간이 없다');
		return owner.id;
	});
	const hasPlaceholder = scenes.includes('placeholder');
	const media = new Set(uses.map(({ ref }) => ref.slice('media:'.length)));
	const missing: string[] = [];
	let selection: BakeSelectionJson = { media: [], aliases: {} };
	let derived: DerivedMediaJson = [];
	let failed = !render || segments.some((segment) =>
		metas.scenes.find((meta) => meta.id === segment.scene)?.version !== segment.sceneVersion);
	try {
		for (const candidate of await ports.candidates(uses)) media.add(candidate);
		selection = await ports.select(uses);
		derived = await ports.derived(uses);
		const used = new Set([...Object.keys(selection.aliases), ...Object.values(selection.aliases)]);
		for (const { play, poster } of derived) {
			if (play) used.add(play);
			if (poster) used.add(poster);
		}
		for (const sha of used) {
			media.add(sha);
			if (!await ports.verified(sha)) missing.push(sha);
		}
	} catch (error) {
		console.error('자동 굽기 매체를 확인하지 못했다', deck.id, error);
		failed = true;
	}
	const { deckHash, mediaHash } = bakeInputHashes(deck, selection);
	const input = hash([BAKE_OUTPUT_VERSION, deckHash, render, mediaHash, derived, missing]);
	return {
		input, derived, deckHash, mediaHash, render, scenes, theme, media: [...media], segmentIds, hasPlaceholder, canvas: presenter.canvas,
		stageFailed: !current.lastBuild?.ok,
		state: !segments.length ? 'empty' : failed || missing.length || !current.lastBuild?.ok ? 'failed' : 'checking'
	};
}
