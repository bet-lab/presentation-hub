/** 비교에서 지목할 때만 저장한 판을 편집기의 플레이어로 연다. 정지 그림만 볼 때는 덱도 플레이어도 받지 않는다. */
import { readChanges, type ChangesJson, type ChangeSide } from './changes.wire.ts';
import { workspacePath } from './deck-version.client.ts';

/** 현재 그린 문서와 순번을 벗어난 물체 응답은 받지 않는다. */
export type PictureStamp = { generation: string; document: string; segment: string; seq: number };
/** 첫 장면의 진행도는 구간의 시작이고 요청 파일에서는 beat를 생략한다. */
export type ReviewPicture = {
	base: string; name: string; deck: string; segment: string; which: 'now' | 'next'; version: string;
	revision: string; generation: string; picture?: string; canvas: { w: number; h: number }; stop: number; beat: number | null; at: number; progress: number;
};

/** 멈춤점이 적은 쪽은 마지막 그림을 보인다. 그 그림에 실제로 있는 멈춤점만 쓴다. */
export function reviewStop({ segment, first, count }: ChangeSide, shown: number) {
	const stop = Math.min(shown, count - 1);
	const beat = segment.beats[stop - 1]?.at ?? null;
	return { stop, beat, at: first + stop, progress: beat ?? segment.range?.[0] ?? 0 };
}

/** 꺼낸 판을 검증하려고 읽는 최소한의 편집기 정보다. */
type Stage = { id: string; player: string; sceneMetas: unknown };
type Deck = { canvas: ReviewPicture['canvas']; segments: readonly { id: string; beats: readonly { at: number }[] }[] };
type Drawn = { result: (PictureStamp & { at: number; progress: number }) | null; error: string | null };
type Publish = (result: PictureStamp | null, error: string) => void;

/** 세대가 맞는 플레이어의 주소만 열고 새 문서와 순번 확인은 편집기 연결에 맡긴다. */
export type Preview = {
	player(picture: Pick<ReviewPicture, 'which' | 'generation'>): string | undefined;
	draw(frame: HTMLIFrameElement, picture: ReviewPicture, publish: Publish): () => void;
};

/** 이력의 맨 위 커밋과 비교 커밋은 다를 수 있다. 원문을 받은 다음에도 그 비교 판이 맞는지 확인한다. */
export function sameEdition(changes: ChangesJson | null, picture: ReviewPicture): boolean {
	return !!changes && (picture.which === 'next' ? changes.head : changes.live) === picture.revision
		&& changes.built[picture.which] === picture.generation && !changes.blocks.some(({ code }) => code === 'build');
}

const CHANGED = '그림의 판이 달라졌습니다. 비교를 다시 읽고 대상을 고르세요.';

/** 한 쪽의 덱을 원문 그대로 열고, 요청한 멈춤점이 다 그려졌을 때만 그 문서의 선택을 허용한다. */
export function reviewPreview<G extends Stage, D extends Deck>(
	stage: (which: ReviewPicture['which']) => G | undefined,
	open: (file: { id: string; text: string }, scenes: unknown) => { ok: true; deck: D } | { ok: false },
	create: (options: { frame: HTMLIFrameElement; generation: G; publish(state: Drawn): void }) =>
		{ show(deck: D, place: { segment: string; beat: number }): void; dispose(): void }
): Preview {
	return {
		player({ which, generation }) {
			const found = stage(which);
			return found?.id === generation ? found.player : undefined;
		},
		draw(frame, picture, publish) {
			const over = new AbortController();
			const signal = AbortSignal.any([over.signal, AbortSignal.timeout(20_000)]);
			let session: ReturnType<typeof create> | undefined;
			/** 늦은 읽기와 그림의 답은 화면을 떠난 뒤에는 버린다. */
			async function show() {
				const { base, name, deck, segment, version, stop, which, canvas } = picture;
				const generation = stage(which);
				if (!generation || generation.id !== picture.generation) return publish(null, CHANGED);
				const api = base + '/api';
				const path = workspacePath(api, which === 'next' ? name : null) + '/decks/' + deck + '/history/' + version;
				const [source, current] = await Promise.all([path, workspacePath(api, name) + '/changes'].map((url) => fetch(url, { signal, cache: 'no-store' })));
				if (!source.ok || !current.ok) throw new Error('판 읽기 실패');
				const [text, changes] = await Promise.all([source.text(), current.json().then(readChanges)]);
				if (over.signal.aborted) return;
				if (!sameEdition(changes, picture)) return publish(null, CHANGED);
				const result = open({ id: deck, text }, generation.sceneMetas);
				if (!result.ok) return publish(null, '이 판의 덱을 열지 못했습니다. 글만 남기거나 비교를 다시 읽으세요.');
				const drawn = result.deck;
				const slide = drawn.segments.find(({ id }) => id === segment);
				if (!slide || drawn.canvas.w !== canvas.w || drawn.canvas.h !== canvas.h ||
					(stop ? slide.beats[stop - 1]?.at : null) !== picture.beat) return publish(null, CHANGED);
				session = create({ frame, generation, publish({ result, error }) {
					if (over.signal.aborted) return;
					if (!result) return publish(null, error ?? '');
					if (result.at !== picture.at || result.progress !== picture.progress || result.segment !== segment ||
						result.generation !== picture.generation) return publish(null, CHANGED);
					publish(result, '');
				} });
				session.show(drawn, { segment, beat: stop });
			}
			void show().catch(() => {
				if (!over.signal.aborted) publish(null, '그림을 열지 못했습니다. 연결을 확인하고 다시 시도하세요.');
			});
			return () => { over.abort(); session?.dispose(); };
		}
	};
}
