import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { error } from '@sveltejs/kit';
import { createBakeQueue, type BakeJob } from './bake-queue.server.ts';
import { publicationStamp, publishedFile, readPublishedHtml } from './bake-store.server.ts';
import { deckStamp, deckTags, watchBakeInputs, type BakeChangeJson, type DeckTagsJson } from './bake-watch.server.ts';
import { buildEventOf, buildNotice, greeting, sceneMetasOf, type BuildNoticeJson, type BuiltGenerationJson, type DeckIssueJson, type DerivedMediaJson, type GenerationsJson, type SceneMetaListJson, type SourcePinJson } from './generation.wire.ts';
import type { DrawingSignaturesJson } from './generation.values.ts';
import { inputOf, mediaStamp, type OpenedInput, readLiveInput, renderKey, type InputPorts, type LiveInput } from './live-input.server.ts';
import { bakeStatus, publishLive, type BakeStatusJson, type PublishOptions } from './live-publish.server.ts';
import { readLiveSource } from './source-check.server.ts';
import type { WatchMode } from './tree-watch.server.ts';
import { rememberGeneration } from './generation-use.server.ts';
import { withPreparedGeneration } from './validated-generation.server.ts';
import { deckFile, NO_SLIDES_TO_EXPORT, plainText } from './serve.server.ts';
import { createGenerationWatch } from './watch.server.ts';
import { htmlWithoutNotes, zipWithoutNotes } from './zip-without-notes.server.ts';

type List = {
	decks: { id: string; tag?: string; title: string; canvas: { w: 1280; h: 720 | 800 }; theme: string; segmentCount: number; excluded?: number; edited?: number; bake?: BakeStatusJson; warnings: DeckIssueJson[] }[];
	unreadable: { id: string; errors: DeckIssueJson[] }[];
};
export type LiveListJson = {
	decks: (List['decks'][number] & { bake: BakeStatusJson; notes?: LiveInput['notes'] })[];
	unreadable: List['unreadable'];
	generation: string | null;
	revision: string;
};
/**
 * 지금 저장된 덱으로 구운 HTML. differs와 placeholder는 대조에 걸린 판이지만 파일은 온전하다. 번호는 1부터 센 정지 자리다.
 * unchecked는 대조를 마치지 못한 자리이고, placeholder는 대조에 걸린 판에도 자리 표시가 남았는지다. 한도를 넘은 파일은 본문 없이 크기만 준다.
 */
export type FinishedBakeJson =
	| {
		state: 'ready' | 'differs' | 'placeholder'; html: Uint8Array; sha256: string;
		places?: BakeStatusJson['places']; stops: number; slides: number; different: number[]; unchecked: number[]; placeholder: boolean;
	}
	| { state: 'too-large'; size: number }
	| { state: 'checking' | 'empty' }
	| { state: 'failed'; message: string };
/** tags 는 앞 알림 뒤에 파일이 바뀐 덱이고, 굽기만 나아갔으면 비어 있다. 무엇이 바뀌었는지 모르면 없다. */
type Notice = { event: 'decks'; data: { revision: string; tags?: DeckTagsJson } };
type Options = PublishOptions & InputPorts & {
	builderJs: string;
	skipBake: boolean;
	/** 시작 때 작업 트리를 다 맞추지 못했다. 복구 전에는 읽기와 빌드를 시작하지 않는다. */
	startBlocked?: boolean;
	watchMode?: WatchMode;
	list(scenes: SceneMetaListJson): Promise<List>;
	objectHomes(): Promise<string[]>;
	/** 구운 HTML 에서 발표자 노트를 뺀 파일. 뺄 수 없는 꼴이면 null 이다. 잇지 않으면 노트를 뺀 파일을 내주지 않는다 */
	withoutNotes?(html: Uint8Array): Promise<Buffer<ArrayBuffer> | null>;
	publish(notice: BuildNoticeJson | Notice): void;
};

type Candidate = BuiltGenerationJson & { sourcePins?: SourcePinJson[]; drawing?: DrawingSignaturesJson; deckDigests?: ReadonlyMap<string, string> };

type Entry = {
	source: LiveInput;
	status: BakeStatusJson;
	stamp: string | undefined;
	publication?: { stamp: string; observed: boolean };
	lockWarning?: string;
	retryOnBuild?: boolean;
};
const checking = (input: string): BakeStatusJson => ({ state: 'checking', input, different: [] });
// 동시에 다시 읽은 덱들이 서로 다른 I/O 차례에 끝날 때 목록 전체를 그때마다 청하지 않게 한다.
const INPUT_NOTICE_MS = 50;

/** 라이브 한 곳에만 감시·큐·판정을 둔다. 작업 공간은 세대 풀만 쓴다. */
export function createLiveBakes(o: Options) {
	const { contentRoot } = o;
	let revision = randomUUID();
	// 깨진 장면을 원래대로 돌리면 복구한 세대의 id도 전과 같다. 성공한 빌드마다 따로 센다.
	let successfulBuilds = 0;
	let closed = false;
	let watch: ReturnType<typeof watchBakeInputs> | undefined;
	let retry: ReturnType<typeof setTimeout> | undefined;
	let closing: Promise<void> | undefined;
	const entries = new Map<string, Entry>();
	// 장면 필드가 맞지 않으면 입력 서명을 만들 수 없다. 파일이 남은 덱만 다음 성공 세대에서 다시 연다. 값은 그때 읽은 파일의 서명이다.
	const rejected = new Map<string, string>();
	const byMedia = new Map<string, Set<string>>();
	const reading = new Map<string, Promise<void>>();
	const pending = new Set<Promise<void>>();
	const readers = new Set<Promise<unknown>>();
	let writing: Promise<void> | undefined;
	let blocked = o.startBlocked ?? false;
	let paused = blocked;
	let rescan = false;
	// 처음 읽는 도중에는 빠진 매체의 역색인이 아직 없다. 그동안 들어온 변경도 게시 전에 대조한다.
	const observations = new Set<Set<string>>();
	let notified = false;
	let inputNotice: ReturnType<typeof setTimeout> | undefined;
	/** 모두에게 보낸 앞 알림 뒤에 파일이 바뀐 덱. 덱이 아닌 입력이 바뀌었거나 전부 다시 읽으면 무엇이 달라졌는지 말할 수 없어 null이다. */
	let saved: Set<string> | null = new Set();
	const notify = () => {
		const data = { revision, ...deckTags(contentRoot, saved) };
		saved = new Set();
		o.publish({ event: 'decks', data });
	};
	const flushNotice = () => {
		clearTimeout(inputNotice);
		inputNotice = undefined;
		if (closed || notified) return;
		notified = true;
		queueMicrotask(() => {
			notified = false;
			if (paused) rescan = true;
			else if (!closed) notify();
		});
	};
	const changed = (deferInputNotice = false) => {
		if (closed) return;
		if (paused) {
			rescan = true;
			return;
		}
		revision = randomUUID();
		if (!deferInputNotice) flushNotice();
		else if (!notified) inputNotice ??= setTimeout(flushNotice, INPUT_NOTICE_MS).unref();
	};
	const track = (work: Promise<void>) => {
		pending.add(work);
		void work.finally(() => pending.delete(work));
		return work;
	};
	const forget = (id: string) => {
		for (const hash of entries.get(id)?.source.media ?? []) {
			const ids = byMedia.get(hash);
			ids?.delete(id);
			if (!ids?.size) byMedia.delete(hash);
		}
		entries.delete(id);
	};
	const remember = (id: string, source: LiveInput | null, stamp: string | undefined) => {
		const old = entries.get(id);
		forget(id);
		if (!source && stamp !== undefined) rejected.set(id, stamp);
		else rejected.delete(id);
		if (!source) return;
		// 한꺼번에 입력을 바꿀 때에도 무관한 덱은 앞 판정과 보관본의 서명을 지킨다.
		// 검증한 세대 인수도 성공한 빌드다. 자식 실패로 재시도를 기다리던 덱은 입력이 같아도 다시 굽는다.
		if (paused && old && !old.retryOnBuild && old.source.input === source.input && old.source.state === source.state &&
			old.source.sourceIndices?.join() === source.sourceIndices?.join()) {
			entries.set(id, { ...old, source, stamp });
		} else {
			entries.set(id, { source, stamp, status: { ...checking(source.input), state: source.state } });
		}
		for (const hash of source.media) {
			const ids = byMedia.get(hash) ?? new Set<string>();
			ids.add(id);
			byMedia.set(hash, ids);
		}
		if (!paused && source.state === 'checking' && !o.skipBake) queue.invalidate(id);
	};
	const failure = (id: string, error: unknown) => {
		if (closed) return;
		console.error('덱을 자동으로 굽지 못했다', id, error);
		const entry = entries.get(id);
		if (entry) {
			entry.status = { ...checking(entry.source.input), state: 'failed' };
			const warning = queue.lockWarning(id);
			if (warning) entry.lockWarning = warning;
			else delete entry.lockWarning;
			entry.publication = { stamp: publicationStamp(o, id), observed: false };
		}
		changed();
	};

	/** 감시가 아직 못 본 저장도 비교와 게시 앞에서 잡는다. 세대가 실패했으면 직전 세대로 통과시키지 않는다. */
	const run = async (job: BakeJob) => {
		if (paused) return;
		const { id } = job;
		const entry = entries.get(id);
		if (!entry) return;
		// 실제로 판이 바뀐 알림만 한 번 소비한다. 잠금 경고 때 기록한 감시 기준으로는 일시 실패를 복원하지 않는다.
		const publication = entry.publication;
		const observedPublication = publication?.observed ? publication.stamp : undefined;
		delete entry.publication;
		const homes = entry.source.media.length ? await o.objectHomes() : [];
		const media = () => mediaStamp(contentRoot, homes, entry.source.media);
		const before = media();
		const sameDeck = () => job.isCurrent() && media() === before && entry.stamp === deckStamp(contentRoot, id);
		// 마지막 비동기 확인 뒤 게시 잠금을 잡는 사이에도 원본은 바뀔 수 있다.
		const unchanged = () => job.isCurrent() && generations.confirmSources(entry.source) && sameDeck();
		let confirmedAt = successfulBuilds;
		let pins: readonly string[] = [];
		const confirm = async () => {
			if (!job.isCurrent()) return null;
			await generations.idle();
			const current = await generations.current();
			if (!sameDeck() || !current.lastBuild?.ok) return null;
			const read = await readLiveInput(contentRoot, id, current, o);
			if (!unchanged() || read?.state !== 'checking' || read.input !== entry.source.input) return null;
			confirmedAt = successfulBuilds;
			pins = current.generation?.manifest.pins ?? [];
			return current.lastBuild.generation;
		};
		const result = await publishLive(o, job, entry.source, confirm, unchanged, observedPublication, () => pins);
		if (!job.isCurrent() || !result || entries.get(id) !== entry) return;
		if (result === 'busy') {
			if (publication) entry.publication = { stamp: publication.stamp, observed: false };
			return result;
		}
		if (result === 'changed' || result === 'rebuild') {
			if (result === 'rebuild') generations.rebuild();
			refresh(id);
			return;
		}
		if ('childFailure' in result) {
			// 자식이 사본을 뜬 뒤 복구 빌드가 먼저 끝났으면 지금 다시 읽는다.
			// 아직이면 다음 성공 알림을 기다린다. 실패 자체로 빌드를 요청하지 않는다.
			if (confirmedAt !== successfulBuilds) {
				void refresh(id);
				return;
			}
			entry.retryOnBuild = true;
			throw new Error(result.childFailure);
		}
		delete entry.lockWarning;
		entry.status = result.bake;
		entry.publication = { stamp: result.stamp, observed: false };
		changed();
	};
	const queue = createBakeQueue({ run, onError: failure });

	/** 같은 덱은 앞서 읽기 시작한 결과도 폐기한다. 다른 덱의 저장·실패는 이 덱의 대기 시간을 다시 시작하지 않는다. */
	function refresh(id: string, batch = false): Promise<void> {
		if (closed) return Promise.resolve();
		queue.cancel(id);
		saved?.add(id);
		const old = entries.get(id);
		const withdrew = old && (!batch || old.status.state !== 'checking');
		if (old) {
			old.status = checking(old.source.input);
			delete old.publication;
			delete old.lockWarning;
			delete old.retryOnBuild;
		}
		const work = Promise.resolve().then(async () => {
			// onChange 는 세대가 예약되기 직전에 온다. 이 마이크로태스크부터 그 예약을 기다릴 수 있다.
			await generations.idle();
			if (closed || reading.get(id) !== work) return;
			const current = await generations.current();
			const stamp = deckStamp(contentRoot, id);
			const observed = new Set<string>();
			observations.add(observed);
			const source = await readLiveInput(contentRoot, id, current, o).finally(() => observations.delete(observed));
			const latest = await generations.current();
			if (closed || reading.get(id) !== work) return;
			if (stamp !== deckStamp(contentRoot, id) || current.lastBuild !== latest.lastBuild ||
				source?.media.some((hash) => observed.has(hash))) {
				void refresh(id, batch);
				return;
			}
			remember(id, source, stamp);
			if (!batch || !old || source?.state !== 'checking') changed();
			else if (old.status.input !== source.input) changed(true);
		}).catch((error: unknown) => {
			if (reading.get(id) === work) failure(id, error);
		}).finally(() => {
			if (reading.get(id) === work) reading.delete(id);
		});
		reading.set(id, work);
		if (withdrew) changed();
		return track(work);
	}
	/** 같은 변경에서 읽는 덱만 입력 갱신 알림을 함께 내보낸다. 각 굽기는 자기 입력이 확인되는 대로 예약한다. */
	const refreshBatch = (ids: string[]) => ids.map((id) => refresh(id, ids.length > 1));

	/** 열린 화면에도 저장소 변경을 알린다. 값이 달라진 덱만 판정을 거두고 큐에서 파일 해시까지 다시 본다. */
	function checkPublications(): void {
		if (paused) return;
		for (const [id, entry] of entries) {
			if (entry.publication === undefined || o.skipBake) continue;
			const stamp = publicationStamp(o, id);
			if (entry.publication.stamp === stamp) continue;
			delete entry.lockWarning;
			entry.publication = { stamp, observed: true };
			delete entry.retryOnBuild;
			entry.status = checking(entry.source.input);
			queue.invalidate(id);
			changed();
		}
	}
	const publications = setInterval(checkPublications, 250);
	publications.unref();

	/** 삭제된 덱도 이전 역색인에서 걷는다. */
	async function allIds(current: GenerationsJson) {
		const list = await o.list(sceneMetasOf(current));
		return new Set([...entries.keys(), ...rejected.keys(), ...list.decks.map(({ id }) => id), ...list.unreadable.map(({ id }) => id)]);
	}
	async function scan() {
		saved = null;
		const current = await generations.current();
		if (closed) return;
		const ids = await allIds(current);
		if (closed) return;
		await Promise.all(refreshBatch([...ids]));
		saved = null;
		changed();
	}
	const report = (error: unknown) => console.error('자동 굽기 감시를 대조하지 못했다', error);
	const onInput = (change: BakeChangeJson) => {
		if (closed) return;
		if (paused) {
			rescan = true;
			return;
		}
		if (change.kind === 'rescan') reconcile();
		else if (change.kind === 'deck') void refresh(change.id);
		else {
			saved = null;
			for (const observed of observations) observed.add(change.hash);
			refreshBatch([...(byMedia.get(change.hash) ?? [])]);
		}
	};
	const stage = createGenerationWatch({
		settings: o, builderJs: o.builderJs, watchMode: o.watchMode,
		onChange(change, affects) {
			if (!change.build) return;
			saved = null;
			const ids: string[] = [];
			for (const [id, { source }] of entries) if (affects(source)) ids.push(id);
			refreshBatch(ids);
		},
		onBuild(event) {
			if (event.ok) successfulBuilds++;
			o.publish(buildNotice(event));
			track(generations.current().then((current) => {
				if (closed) return;
				const ids = event.ok ? [...rejected.keys()].filter((id) => !reading.has(id)) : [];
				for (const [id, { source, retryOnBuild }] of entries) {
					if (reading.has(id)) continue;
					if (source.render !== renderKey(current, source) || (event.ok && (source.stageFailed || retryOnBuild))) ids.push(id);
				}
				saved = null;
				refreshBatch(ids);
				changed();
			}).catch(report));
		}
	}, blocked);
	const { generations } = stage;

	/** 감시를 먼저 건다. 대조만 실패한 경우 이미 설치한 감시는 그대로 쓴다. */
	async function install() {
		if (!watch) {
			const objectHomes = await o.objectHomes();
			if (closed) return;
			watch = watchBakeInputs({ contentRoot, objectHomes, watchMode: o.watchMode, onChange: onInput });
		}
	}
	function reconcile(): Promise<void> {
		clearTimeout(retry);
		retry = undefined;
		if (paused) {
			rescan = true;
			return Promise.resolve();
		}
		return track(install().then(scan).catch((error: unknown) => {
			if (closed || retry) return;
			report(error);
			retry = setTimeout(reconcile, 1000);
			retry.unref();
		}));
	}
	const initial = blocked ? Promise.resolve() : reconcile();

	/**
	 * 세대만 읽은 뒤 파일을 여는 사이에도 쓰기가 끼어들 수 있다. 마지막 파일을 읽을 때까지 한 번에 보호한다. 덱 파일을 읽지 않는
	 * 발표 사본은 filesToo 를 끄고, 쓰기가 끝나기를 기다리지 않은 채 지금 세대로 그린다.
	 */
	async function read<T>(use: (current: GenerationsJson) => Promise<T>, filesToo = true): Promise<T> {
		if (!filesToo) return use(await generations.current());
		while (writing) await writing;
		if (blocked || closed) error(503, '라이브 작업 트리를 확인하는 중입니다.');
		const work = generations.current().then(use);
		readers.add(work);
		try {
			return await work;
		} finally {
			readers.delete(work);
		}
	}

	/** 덱·관계·장면이 함께 바뀔 수 있다. 전부 읽는 데 성공한 뒤에만 게시할 표를 바꾼다. */
	async function inputsFor(generation: BuiltGenerationJson, decks?: ReadonlyMap<string, string>) {
		const current = { generation, lastBuild: buildEventOf({ ok: true, ...generation }) };
		const ids = await allIds(current);
		for (const id of decks?.keys() ?? []) ids.add(id);
		const reads = await Promise.allSettled([...ids].map(async (id) => {
			const stamp = deckStamp(contentRoot, id);
			// 이전에만 있던 덱은 없어야 하고, 새로 생긴 덱도 검사한 목록에 있어야 한다.
			if (decks) {
				const file = stamp ? await readLiveSource(join(contentRoot, 'decks', id, 'deck.json')) : undefined;
				if (file === null || file?.digest !== decks.get(id)) return null;
			}
			const source = await readLiveInput(contentRoot, id, current, o);
			return { id, source, stamp };
		}));
		const inputs = reads.map((read) => {
			if (read.status === 'rejected') throw read.reason;
			return read.value;
		});
		return inputs.every((input) => input !== null) ? inputs : null;
	}

	/**
	 * 지금 저장된 덱의 구운 파일을 읽는다. deck은 부르는 쪽이 확인한 덱 파일의 sha256이고, 작업 트리의 덱이 그 글이 아니면 checking이다.
	 * 판정이 failed여도 파일은 있을 수 있으므로 상태가 아니라 보관본에 적힌 입력으로 가린다. 굽기도 빌드도 기다리지 않고, 게시 잠금도 잡지 않는다.
	 */
	async function finished(id: string, { deck, limit }: { deck: string; limit: number }): Promise<FinishedBakeJson> {
		const waiting = { state: 'checking' } as const;
		// 켠 직후에는 첫 빌드가 끝나기를 기다리지 않고 답한다.
		if (!stage.snapshot().lastBuild) return waiting;
		return read(async (current): Promise<FinishedBakeJson> => {
			const failed = (message: string) => ({ state: 'failed', message }) as const;
			const entry = entries.get(id);
			const stamp = deckStamp(contentRoot, id);
			if (reading.has(id) || !current.lastBuild) return waiting;
			if (!entry && stamp !== undefined && rejected.get(id) === stamp) {
				const found = (await o.list(sceneMetasOf(current))).decks.find((deck) => deck.id === id);
				if (found?.excluded && !found.segmentCount) return failed('모든 슬라이드가 제외되어 최종본을 보관할 수 없습니다.');
				return failed('덱을 지금의 컴포넌트로 열 수 없어 구운 파일이 없습니다. 편집기에서 덱의 잘못을 먼저 고치세요.');
			}
			// 감시가 아직 보지 못한 저장이다. 알림을 기다리지 않고 바로 다시 읽게 한다.
			if (!entry || entry.stamp !== stamp) {
				void refresh(id);
				return waiting;
			}
			const { source } = entry;
			if (entry.status.state === 'empty') return { state: 'empty' };
			if (!current.lastBuild.ok && current.lastBuild.interrupted) return failed('빌드가 중단돼 지금 덱의 구운 파일을 확인할 수 없습니다. 잠시 뒤 다시 시도하세요.');
			if (!current.lastBuild.ok) return failed('컴포넌트의 빌드가 실패해 지금 덱의 구운 파일을 확인할 수 없습니다. 빌드 오류를 먼저 고치세요.');
			if (source.state === 'failed') return failed('컴포넌트나 그림·영상을 찾지 못해 구운 파일이 없습니다. 덱 목록의 경고를 먼저 확인하세요.');
			if (o.skipBake) return failed('이 허브는 덱을 굽지 않습니다.');
			if (entry.status.state === 'checking') return waiting;

			const file = await readLiveSource(join(contentRoot, 'decks', id, 'deck.json'));
			const again = await readLiveInput(contentRoot, id, current, o);
			const same = () => !closed && entries.get(id) === entry && !reading.has(id) && entry.stamp === deckStamp(contentRoot, id) &&
				generations.confirmSources(source);
			if (file?.digest !== deck || again?.input !== source.input || !same()) return waiting;
			if (entry.status.html === 'too-large') {
				return failed('HTML 크기 한도를 넘어 최종본으로 보관할 수 없습니다. 큰 그림이나 영상을 줄여 주세요.');
			}
			const found = await readPublishedHtml({ ...o, id, inputHash: source.input }, limit);
			if (!same()) return waiting;
			if (!found) {
				// 준비됐다던 판이 사라졌으면 감시가 다시 굽는다.
				return entry.status.state === 'failed' ? failed(entry.lockWarning ?? '덱을 굽지 못해 구운 파일이 없습니다. 허브의 로그를 확인하세요.') : waiting;
			}
			const { record, size, html } = found;
			if (record.htmlHash === null) return waiting;
			if (!html) return { state: 'too-large', size };
			const { state, places, different, unchecked = [] } = bakeStatus(record, source.sourceIndices, source.firstPage);
			return {
				state: state === 'failed' ? 'differs' : state === 'placeholder' ? 'placeholder' : 'ready',
				...(places && { places }), html, sha256: record.htmlHash, stops: record.segmentIds.length, slides: new Set(record.segmentIds).size, different, unchecked,
				placeholder: record.verdict.hasPlaceholder
			};
		});
	}

	async function publishValidated(candidate: Candidate, apply: () => Promise<boolean | 'interrupted' | 'unmoved'>): Promise<boolean | 'external'> {
		if (closed || writing) throw new Error('라이브에 반영할 수 없다');
		const done = Promise.withResolvers<void>();
		writing = done.promise;
		let external = false;
		// 적용은 끝났지만 그 뒤 저장이 끼었다. 후보를 알리지 않고 감시가 새 입력을 읽을 때까지 요청을 붙잡는다.
		const changedAfterApply = () => {
			// 원본을 여는 동안 들어온 교체까지 이번 재빌드에 포함한다. 다음 훑기에서 같은 저장을 반복하지 않는다.
			stage.checkpoint();
			external = true;
			blocked = false;
			rescan = true;
			generations.rebuild();
			return 'external' as const;
		};
		try {
			await initial;
			// 파일 교체 전까지 앞 읽기·빌더·굽기의 자식과 검증을 모두 끝낸다. 취소로 잃은 예약은 재개할 때 되살린다.
			paused = true;
			// 아직 묶는 중인 이전 판의 알림은 인수 뒤의 한 번으로 대신한다. 반영이 취소되면 다시 읽는다.
			if (inputNotice) {
				clearTimeout(inputNotice);
				inputNotice = undefined;
				rescan = true;
			}
			for (const id of entries.keys()) queue.cancel(id);
			await Promise.all([stage.pause(), queue.idle(), Promise.allSettled(readers)]);
			while (pending.size) await Promise.allSettled(pending);
			if (closed) return false;
			return await withPreparedGeneration(o.cacheDir, candidate, async (generation, installGeneration) => {
				if (closed) return false;
				// 콜백의 예외도 HEAD 이동 뒤의 장애일 수 있다. 복구한 결과를 받기 전까지 감시를 풀지 않는다.
				const readPins = stage.sourcesFor(candidate);
				const wasBlocked = blocked;
				blocked = true;
				const result = await apply();
				if (closed || result === 'interrupted') return false;
				if (result === false || result === 'unmoved') {
					// 단순 거절은 진입 전 상태로, 재개가 미이동을 확인했으면 원래 라이브로 돌아간다.
					blocked = result === false && wasBlocked;
					return false;
				}
				stage.checkpoint();
				await install();
				// 폴링이 아직 보지 못한 교체도 지금 대조한다. 이 뒤에 온 실제 변경만 재개 때 다시 읽는다.
				watch?.flush();
				rescan = false;
				const pins = await readPins();
				if (!pins) return changedAfterApply();
				const inputs = await inputsFor(generation, candidate.deckDigests);
				if (!inputs) return changedAfterApply();
				if (closed) return false;
				await installGeneration();
				await rememberGeneration(o.cacheDir, o.contentRoot, generation.manifest.id);
				if (closed) return false;
				watch?.flush();
				if (rescan || inputs.some(({ id, stamp }) => stamp !== deckStamp(contentRoot, id))) return changedAfterApply();
				const event = stage.adopt(generation, pins, candidate.drawing);
				if (!event) return changedAfterApply();
				for (const { id, source, stamp } of inputs) remember(id, source, stamp);
				blocked = false;
				revision = randomUUID();
				o.publish(buildNotice(event));
				saved = null;
				notify();
				return true;
			});
		} finally {
			if (!closed && !blocked && paused) {
				paused = false;
				stage.resume();
				if (external) await generations.idle();
				for (const [id, entry] of entries) {
					// 장기 잠금은 실패로 보이지만 계속 재시도해야 한다.
					if (!o.skipBake && (entry.status.state === 'checking' || entry.lockWarning)) queue.invalidate(id);
				}
				if (rescan) {
					rescan = false;
					void reconcile();
				}
			}
			writing = undefined;
			done.resolve();
		}
	}

	async function decks(): Promise<LiveListJson> {
		await initial;
		return read(async (current) => {
			const list = await o.list(sceneMetasOf(current));
			// 새 덱을 감시보다 먼저 읽었을 수 있다. 목록은 서명까지만 기다리고 굽기나 브라우저를 기다리지 않는다.
			await Promise.all(list.decks.map(({ id }) => {
				const entry = entries.get(id);
				if (!entry) return reading.get(id) ?? refresh(id);
				if (!reading.has(id) && entry.stamp !== deckStamp(contentRoot, id)) return refresh(id);
			}));
			checkPublications();
			return {
				generation: current.generation?.manifest.id ?? null, revision, unreadable: list.unreadable,
				decks: list.decks.map((deck) => {
					if (deck.excluded && !deck.segmentCount) return { ...deck, bake: { ...checking(deck.id), state: 'empty' as const } };
					const entry = entries.get(deck.id);
					const status = entry?.status ?? checking(deck.id);
					// 목록이 읽은 덱의 위치를 쓰되 발표자와 카드가 대조하는 입력 판은 유지한다.
					const bake = deck.bake?.places?.length ? { ...deck.bake, input: status.input } : status;
					const message = entry?.lockWarning;
					const warnings = message ? [...deck.warnings, { rule: 'bake-lock', path: '', message }] : deck.warnings;
					const notes = entry?.source.notes;
					return { ...deck, warnings, bake, ...(notes && notes.tag === deck.tag && entry?.source.input === bake.input && { notes }) };
				})
			};
		});
	}

	return {
		generations, read, publishValidated, finished, decks,
		/**
		 * 구워 둔 HTML 파일을 내려준다. zip 이면 ZIP 파일을 준다. id 는 목록에 있는 덱의 이름과 같을 때만 쓴다. 판정이 지금 덱의 것이고 허브와 같은
		 * 화면으로 구웠을 때만 그 판정의 파일을 준다. notes 가 false 면 발표자 노트를 뺀 파일을 준다.
		 */
		async offline(id: string, { notes = true, zip = false, run, tag, generation }: {
			notes?: boolean; zip?: boolean; run?: string | null; tag?: string | null; generation?: string | null
		} = {}): Promise<Response> {
			if (run) return plainText(400, '발표 구성은 내보내기 창에서 선택해 주세요.');
			const format = zip ? 'zip' : 'html';
			const list = await decks();
			const found = list.decks.find((deck) => deck.id === id);
			if ((tag != null && tag !== found?.tag) || (generation != null && generation !== list.generation)) {
				// 고른 판과 다르다는 답만 번호를 가른다. 창은 이 답에서만 목록을 다시 읽고, 다른 까닭은 글로 보인다.
				return plainText(412, '덱이 바뀌었습니다. 내보내기 창을 다시 열어 확인해 주세요.');
			}
			if (found?.excluded && !found.segmentCount) return plainText(409, NO_SLIDES_TO_EXPORT);
			const bake = found?.bake;
			if (!bake) return plainText(404, '덱을 찾을 수 없습니다.');
			const publication = entries.get(id)?.publication;
			const good = bake.state === 'ready' || bake.state === 'placeholder';
			if (good && !zip && bake.html === 'too-large') return plainText(409, 'HTML 크기 한도를 넘었습니다. ZIP으로 받아 주세요.');
			const file = good && publication ? publishedFile(o, id, publication.stamp, format) : null;
			if (!file) {
				return plainText(409, bake.state === 'checking' ? '파일을 만들고 검사하는 중입니다. 잠시 뒤 다시 받아 주세요.'
					: '받을 수 있는 파일이 없습니다. 덱 목록에서 상태를 확인해 주세요.');
			}
			if (notes) return deckFile(id, format, { size: file.size, bytes: file.slice(0, file.size) });
			const { withoutNotes } = o;
			const silent = withoutNotes && await (zip ? zipWithoutNotes(file, withoutNotes) : htmlWithoutNotes(file, withoutNotes)).catch(() => null);
			return silent ? deckFile(id, format, silent) : plainText(409, '이 파일에서 발표자 노트를 빼지 못했습니다. 덱을 다시 저장해 새로 구운 뒤 받아 주세요.');
		},
		/** 여는 동안 다음 세대가 나와도 문서에 실제로 실은 세대와 덱, 파생본 표의 판을 돌려준다. */
		async documentInput(current: GenerationsJson, deck: OpenedInput): Promise<{ input?: string; derived: DerivedMediaJson; screen?: string }> {
			if (!current.generation || !deck.opened.ok || closed) return { derived: [] };
			const source = await inputOf(deck, current, o);
			return source ? { input: source.input, derived: source.derived, ...(source.notes && { screen: source.notes.screen }) } : { derived: [] };
		},
		greeting: async () => {
			await generations.current();
			// 이 구독에만 가는 지금 상태다. 바뀐 덱은 말하지 않고, 모두에게 갈 다음 알림의 몫으로 남긴다.
			return [...greeting(stage.snapshot()), { event: 'decks' as const, data: { revision } }];
		},
		close() {
			return closing ??= (async () => {
				closed = true;
				clearInterval(publications);
				clearTimeout(retry);
				clearTimeout(inputNotice);
				watch?.close();
				await Promise.all([queue.close(), generations.close(), o.verifier.close(), ...pending, writing]);
			})();
		}
	};
}
