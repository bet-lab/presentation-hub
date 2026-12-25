import type { BakedDeck, BootDeck } from './boot.model.ts';
import { MediaHash } from './canvas.values.ts';
import { SceneLibrary } from './deck.model.ts';
import type { StageEffects } from './effects.client.ts';
import { InvalidValue } from './scene-input.values.ts';

// 발표 문서가 아직 보이지 않은 구간의 파일을 미리 받아 둔다. 무대는 지금 구간과 앞뒤 구간만 올리므로, 발표 중에 허브와 연결이 끊기면
// 그 밖의 구간은 장면 코드가 없어 화면이 앞 장면에 멈춘다. 청중이 보는 움직임을 끊지 않도록 정지 자리에 서 있는 동안에만 하나씩 받는다.
// 받지 못한 파일은 남겨 두었다가 다음 자리에서 다시 받는다. 실패는 알리지 않는다(그 구간을 올릴 때 무대가 스스로 다시 받고, 그때의 실패를 알린다).

/** 자리에 닿은 뒤 받기를 시작할 때까지(ms). 이어서 넘기는 동안에는 받지 않는다 */
export const WARM_UP_REST_MS = 1500;
/** 한 파일을 받은 뒤 다음 파일까지(ms). 받은 코드가 도는 동안 입력과 프레임이 밀리지 않게 틈을 둔다 */
export const WARM_UP_GAP_MS = 50;

/** 파일을 받는 길 */
export type DeckFiles = {
	/** 장면 청크를 불러 모듈로 남긴다 */
	importChunk(url: string): Promise<unknown>;
	/** 파일을 끝까지 받아 브라우저 캐시에 남긴다. 받지 못하면 거절한다 */
	read(url: string): Promise<void>;
	/** media:<sha256> 를 주소로 바꾼다 */
	resolver(ref: string): string;
};

export type WarmUp = {
	/** 정지 자리에 닿았다 */
	stand(): void;
	/** 이동을 시작했다 */
	leave(): void;
	close(): void;
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** 값 안의 매체 참조를 나온 차례로 모은다 */
function mediaIn(value: unknown, found: Set<string>): void {
	if (typeof value === 'string') {
		if (!(MediaHash.parseRef(value) instanceof InvalidValue)) found.add(value);
	} else if (isObject(value)) {
		for (const inner of Object.values(value)) mediaIn(inner, found);
	}
}

/**
 * 덱이 쓰는 파일을 받는 일. 장면 코드와 그 스타일이 매체보다 먼저다. 코드는 작고, 없으면 화면이 아예 서지 않는다.
 * 구운 파일은 모두 문서 안에 있어 받을 것이 없다
 */
export function deckFileJobs(deck: Pick<BootDeck | BakedDeck, 'source' | 'scenes'>, files: DeckFiles): (() => Promise<unknown>)[] {
	if (!(deck.scenes instanceof SceneLibrary) || !isObject(deck.source.deck) || !Array.isArray(deck.source.deck.segments)) return [];
	const segments = deck.source.deck.segments.filter(isObject);
	const used = new Set(segments.map((segment) => segment.scene));
	const media = new Set<string>();
	for (const segment of segments) mediaIn(segment.props, media);
	return [
		...deck.scenes.scenes.filter((scene) => used.has(scene.name.text)).flatMap((scene) => [
			() => files.importChunk(scene.js.href),
			...scene.css.map((css) => () => files.read(css.href))
		]),
		...[...media].map((ref) => () => files.read(files.resolver(ref)))
	];
}

/** 정지 자리에 서 있는 동안 일을 하나씩 한다. 이동을 시작하면 하던 일까지만 하고 멈춘다 */
export function createWarmUp(jobs: (() => Promise<unknown>)[], effects: Pick<StageEffects, 'after'>): WarmUp {
	const waiting = [...jobs];
	let failed: (() => Promise<unknown>)[] = [];
	let standing = false;
	let busy = false;
	let cancel: (() => void) | null = null;

	const later = (ms: number): void => {
		if (!standing || busy || waiting.length === 0) return;
		cancel?.();
		cancel = effects.after(ms, run);
	};
	const run = (): void => {
		cancel = null;
		const job = waiting.shift();
		if (job === undefined) return;
		busy = true;
		// 받는 길이 약속을 내기 전에 던져도 실패로 센다
		void Promise.resolve().then(job).catch(() => { failed.push(job); }).then(() => {
			busy = false;
			later(WARM_UP_GAP_MS);
		});
	};
	const leave = (): void => {
		standing = false;
		cancel?.();
		cancel = null;
	};
	return {
		stand: () => {
			standing = true;
			waiting.push(...failed);
			failed = [];
			later(WARM_UP_REST_MS);
		},
		leave,
		close: () => {
			leave();
			waiting.length = 0;
			failed = [];
		}
	};
}
