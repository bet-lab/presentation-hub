import { randomUUID } from 'node:crypto';
import { createBakeQueue, type BakeJob } from './bake-queue.server.ts';
import { publicationStamp } from './bake-store.server.ts';
import { deckStamp, watchBakeInputs, type BakeChangeJson } from './bake-watch.server.ts';
import { buildNotice, greeting, sceneMetasOf, type BuildNoticeJson, type DeckIssueJson, type DerivedMediaJson, type GenerationsJson, type SceneMetaListJson } from './generation.wire.ts';
import { inputOf, mediaStamp, type OpenedInput, readLiveInput, renderKey, type InputPorts, type LiveInput } from './live-input.server.ts';
import { publishLive, type BakeStatusJson, type PublishOptions } from './live-publish.server.ts';
import type { TreeWatch, WatchMode } from './tree-watch.server.ts';
import { createGenerations } from './watch.server.ts';

type List = {
	decks: { id: string; title: string; canvas: { w: 1280; h: 720 | 800 }; theme: string; segmentCount: number; warnings: DeckIssueJson[] }[];
	unreadable: { id: string; errors: DeckIssueJson[] }[];
};
export type LiveListJson = {
	decks: (List['decks'][number] & { bake: BakeStatusJson })[];
	unreadable: List['unreadable'];
	generation: string | null;
	revision: string;
};
type Notice = { event: 'decks'; data: { revision: string } };
type Options = PublishOptions & InputPorts & {
	builderJs: string;
	skipBake: boolean;
	watchMode?: WatchMode;
	list(scenes: SceneMetaListJson): Promise<List>;
	objectHomes(): Promise<string[]>;
	publish(notice: BuildNoticeJson | Notice): void;
};

type Entry = {
	source: LiveInput;
	status: BakeStatusJson;
	stamp: string | undefined;
	publication?: { stamp: string; observed: boolean };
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
	let watch: TreeWatch | undefined;
	let retry: ReturnType<typeof setTimeout> | undefined;
	let closing: Promise<void> | undefined;
	const entries = new Map<string, Entry>();
	// 장면 필드가 맞지 않으면 입력 서명을 만들 수 없다. 파일이 남은 덱만 다음 성공 세대에서 다시 연다.
	const rejected = new Set<string>();
	const byMedia = new Map<string, Set<string>>();
	const reading = new Map<string, Promise<void>>();
	const pending = new Set<Promise<void>>();
	// 처음 읽는 도중에는 빠진 매체의 역색인이 아직 없다. 그동안 들어온 변경도 게시 전에 대조한다.
	const observations = new Set<Set<string>>();
	let notified = false;
	let inputNotice: ReturnType<typeof setTimeout> | undefined;
	const notice = (): Notice => ({ event: 'decks', data: { revision } });
	const flushNotice = () => {
		clearTimeout(inputNotice);
		inputNotice = undefined;
		if (closed || notified) return;
		notified = true;
		queueMicrotask(() => {
			notified = false;
			if (!closed) o.publish(notice());
		});
	};
	const changed = (deferInputNotice = false) => {
		if (closed) return;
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
	const failure = (id: string, error: unknown) => {
		if (closed) return;
		console.error('덱을 자동으로 굽지 못했다', id, error);
		const entry = entries.get(id);
		if (entry) {
			entry.status = { ...checking(entry.source.input), state: 'failed' };
			entry.publication = { stamp: publicationStamp(o, id), observed: false };
		}
		changed();
	};

	/** 감시가 아직 못 본 저장도 비교와 게시 앞에서 잡는다. 세대가 실패했으면 직전 세대로 통과시키지 않는다. */
	const run = async (job: BakeJob) => {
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
		const confirm = async () => {
			if (!job.isCurrent()) return null;
			await generations.idle();
			const current = await generations.current();
			if (!sameDeck() || !current.lastBuild?.ok) return null;
			const read = await readLiveInput(contentRoot, id, current, o);
			if (!unchanged() || read?.state !== 'checking' || read.input !== entry.source.input) return null;
			confirmedAt = successfulBuilds;
			return current.lastBuild.generation;
		};
		const result = await publishLive(o, job, entry.source, confirm, unchanged, observedPublication);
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
		entry.status = result.bake;
		entry.publication = { stamp: result.stamp, observed: false };
		changed();
	};
	const queue = createBakeQueue({ run, onError: failure });

	/** 같은 덱은 앞서 읽기 시작한 결과도 폐기한다. 다른 덱의 저장·실패는 이 덱의 대기 시간을 다시 시작하지 않는다. */
	function refresh(id: string, batch = false): Promise<void> {
		if (closed) return Promise.resolve();
		queue.cancel(id);
		const old = entries.get(id);
		const withdrew = old && (!batch || old.status.state !== 'checking');
		if (old) {
			old.status = checking(old.source.input);
			delete old.publication;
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
			forget(id);
			if (!source && stamp !== undefined) rejected.add(id);
			else rejected.delete(id);
			if (source) {
				entries.set(id, { source, stamp, status: { ...checking(source.input), state: source.state } });
				for (const hash of source.media) {
					const ids = byMedia.get(hash) ?? new Set<string>();
					ids.add(id);
					byMedia.set(hash, ids);
				}
				if (source.state === 'checking' && !o.skipBake) queue.invalidate(id);
			}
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
		for (const [id, entry] of entries) {
			if (entry.publication === undefined || o.skipBake) continue;
			const stamp = publicationStamp(o, id);
			if (entry.publication.stamp === stamp) continue;
			entry.publication = { stamp, observed: true };
			delete entry.retryOnBuild;
			entry.status = checking(entry.source.input);
			queue.invalidate(id);
			changed();
		}
	}
	const publications = setInterval(checkPublications, 250);
	publications.unref();

	/** 감시 오류·이름 없는 알림·시작 때만 전체를 다시 연다. 삭제된 덱도 이전 역색인에서 걷는다. */
	async function scan() {
		const current = await generations.current();
		if (closed) return;
		const list = await o.list(sceneMetasOf(current));
		if (closed) return;
		const ids = new Set([...entries.keys(), ...rejected, ...list.decks.map(({ id }) => id), ...list.unreadable.map(({ id }) => id)]);
		await Promise.all(refreshBatch([...ids]));
		changed();
	}
	const report = (error: unknown) => console.error('자동 굽기 감시를 대조하지 못했다', error);
	const onInput = (change: BakeChangeJson) => {
		if (closed) return;
		if (change.kind === 'rescan') reconcile();
		else if (change.kind === 'deck') void refresh(change.id);
		else {
			for (const observed of observations) observed.add(change.hash);
			refreshBatch([...(byMedia.get(change.hash) ?? [])]);
		}
	};
	const generations = createGenerations({
		settings: o, builderJs: o.builderJs, watchMode: o.watchMode,
		onChange(change, affects) {
			if (!change.build) return;
			const ids: string[] = [];
			for (const [id, { source }] of entries) if (affects(source)) ids.push(id);
			refreshBatch(ids);
		},
		onBuild(event) {
			if (event.ok) successfulBuilds++;
			o.publish(buildNotice(event));
			track(generations.current().then((current) => {
				if (closed) return;
				const ids = event.ok ? [...rejected].filter((id) => !reading.has(id)) : [];
				for (const [id, { source, retryOnBuild }] of entries) {
					if (reading.has(id)) continue;
					if (source.render !== renderKey(current, source) || (event.ok && (source.stageFailed || retryOnBuild))) ids.push(id);
				}
				refreshBatch(ids);
				changed();
			}).catch(report));
		}
	});

	/** 감시를 먼저 건다. 대조만 실패한 경우 이미 설치한 감시는 그대로 쓴다. */
	async function installAndScan() {
		if (!watch) {
			const objectHomes = await o.objectHomes();
			if (closed) return;
			watch = watchBakeInputs({ contentRoot, objectHomes, watchMode: o.watchMode, onChange: onInput });
		}
		await scan();
	}
	function reconcile(): Promise<void> {
		clearTimeout(retry);
		retry = undefined;
		return track(installAndScan().catch((error: unknown) => {
			if (closed || retry) return;
			report(error);
			retry = setTimeout(reconcile, 1000);
			retry.unref();
		}));
	}
	const initial = reconcile();

	return {
		generations,
		/** 여는 동안 다음 세대가 나와도 문서에 실제로 실은 세대와 덱, 파생본 표의 판을 돌려준다. */
		async documentInput(current: GenerationsJson, deck: OpenedInput): Promise<{ input?: string; derived: DerivedMediaJson }> {
			if (!current.generation || !deck.opened.ok || closed) return { derived: [] };
			const source = await inputOf(deck, current, o);
			return source ? { input: source.input, derived: source.derived } : { derived: [] };
		},
		greeting: async () => [...greeting(await generations.current()), notice()],
		async decks(): Promise<LiveListJson> {
			await initial;
			const current = await generations.current();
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
					const bake = entries.get(deck.id)?.status ?? checking(deck.id);
					const message = bake.state === 'failed' && queue.lockWarning(deck.id);
					const warnings = message ? [...deck.warnings, { rule: 'bake-lock', path: '', message }] : deck.warnings;
					return { ...deck, warnings, bake };
				})
			};
		},
		close() {
			return closing ??= (async () => {
				closed = true;
				clearInterval(publications);
				clearTimeout(retry);
				clearTimeout(inputNotice);
				watch?.close();
				await Promise.all([queue.close(), generations.close(), o.verifier.close(), ...pending]);
			})();
		}
	};
}
