import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { BakeSelectionJson } from './auto-bake.wire.ts';
import type { BakePorts } from './bake-command.server.ts';
import { withoutNotes } from './bake-notes.wire.ts';
import { bakeInputHashes } from './bake-sources.server.ts';
import { objectStamp, realPath, stamp } from './bake-stamp.server.ts';
import { comparisonInput } from './comparison-input.server.ts';
import { readOpenedDeck, sceneMetasOf, type DerivedMediaJson, type GenerationsJson } from './generation.wire.ts';

export type OpenedInput = Awaited<ReturnType<BakePorts['openDeck']>> & { tag?: string };
type Uses = BakeSelectionJson['media'];
export type InputPorts = Pick<BakePorts, 'openDeck'> & {
	candidates(uses: Uses): Promise<string[]>;
	select(uses: Uses): Promise<BakeSelectionJson>;
	derived(uses: Uses): Promise<DerivedMediaJson>;
	verified(hash: string): Promise<boolean>;
};
export type LiveInput = {
	input: string;
	/** 이 판의 태그와 노트를 뺀 입력. 발표자가 직접 저장한 판에만 두 창의 연결을 이어 간다. */
	notes?: { tag: string; screen: string; comparison: string };
	/** 발표 문서도 입력 판을 계산할 때의 표로 그린다. 그 사이 바뀐 관계 파일을 다시 읽지 않는다. */
	derived: DerivedMediaJson;
	deckHash: string;
	mediaHash: string;
	scenes: string[];
	theme: string;
	render: string;
	media: string[];
	segmentIds: string[];
	sourceIndices?: number[];
	firstPage?: number;
	canvas: { w: number; h: number };
	hasPlaceholder: boolean;
	stageFailed: boolean;
	state: 'checking' | 'empty' | 'failed';
};

const hash = (value: object): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * 매체 확인 도중 후보의 바이트나 선택 순서가 바뀌었는지 게시 직전까지 대조한다.
 * 관계는 파일 이름으로 정해지므로 해당 원본의 관계 폴더만 본다. 빠진 후보도 위치를 고정한다.
 */
export function mediaStamp(contentRoot: string, homes: readonly string[], hashes: readonly string[]): string {
	const roots = homes.map(realPath);
	return hashes.flatMap((hash) => [
		stamp(join(contentRoot, 'media/derived', hash)),
		stamp(join(contentRoot, 'media/meta', hash.slice(0, 2), hash + '.json')),
		...roots.map((root) => root && objectStamp(root, join(root, hash.slice(0, 2), hash)))
	]).join('/');
}

type RenderTarget = Pick<LiveInput, 'scenes' | 'theme'>;

/** 빠진 장면이 있어도 두 창과 첫 그림은 나머지 서명을 구분한다. 온전한 덱은 기존 해시를 유지한다. */
function renderOf(current: GenerationsJson, deck: RenderTarget) {
	const signatures = current.generation?.manifest.signatures;
	if (!signatures) return { render: '', complete: false };
	const theme = signatures.themes.find(([name]) => name === deck.theme)?.[1] ?? { missing: deck.theme };
	const scenes = deck.scenes.map((id) => signatures.scenes.find(([name]) => name === id)?.[1] ?? { missing: id });
	const complete = typeof theme === 'string' && scenes.every((signature) => typeof signature === 'string');
	return { render: hash([signatures.player, theme, scenes]), complete };
}

/** 세대 전체의 id는 사본을 확인할 때만 쓴다. 무관한 장면·테마가 바뀌어도 이 서명은 같다. */
export function renderKey(current: GenerationsJson, deck: RenderTarget): string {
	return renderOf(current, deck).render;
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
	{ opened, presenter, uses, tag }: OpenedInput, current: GenerationsJson, ports: InputPorts
): Promise<LiveInput | null> {
	const metas = sceneMetasOf(current);
	if (!opened.ok || !presenter) return null;
	const { deck } = opened;
	const { theme, segments } = deck;
	const scenes = [...new Set(segments.map((segment) => segment.scene))];
	const { render, complete } = renderOf(current, { scenes, theme });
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
	let failed = !complete || segments.some((segment) =>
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
	const rest = [render, mediaHash, derived, missing, current.generation?.manifest.signatures?.bake];
	const input = hash([deckHash, ...rest]);
	// 입력 판이나 카드 보관함의 열쇠에서는 노트를 빼지 않는다. 발표자가 저장한 원문의 태그가 맞을 때도
	// 그 사이 장면, 테마, 매체 등이 함께 바뀌지 않았는지 별도로 대조한다.
	const silent = tag && withoutNotes({ deck, presenter });
	const read = silent && readOpenedDeck(opened);
	const notes = tag && read && typeof deck.id === 'string' && {
		tag, screen: hash([silent, ...rest]), comparison: comparisonInput(deck.id, read, derived)
	};
	return {
		...(notes && { notes }),
		...(opened.sourceIndices && { sourceIndices: opened.sourceIndices }),
		...(deck.firstPage && { firstPage: deck.firstPage }),
		input, derived, deckHash, mediaHash, render, scenes, theme, media: [...media], segmentIds, hasPlaceholder, canvas: presenter.canvas,
		stageFailed: !current.lastBuild?.ok,
		state: !segments.length ? 'empty' : failed || missing.length || !current.lastBuild?.ok ? 'failed' : 'checking'
	};
}
