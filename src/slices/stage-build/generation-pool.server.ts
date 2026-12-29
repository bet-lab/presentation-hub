import { error } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import { createNotifier, type Notice, type Notifier } from '../../platform/notify.server.ts';
import { deckTags } from './bake-watch.server.ts';
import { buildNotice, greeting, type GenerationsJson } from './generation.wire.ts';
import type { SourceUse } from './source-check.server.ts';
import { createWorkspaceRead, type FrozenSource, type PinnedExperiment } from './workspace-read.server.ts';
import { createGenerations, type Generations } from './watch.server.ts';

// 작업 공간마다 감시 빌드를 돌린다. 작업 공간 하나에 감시 빌드(createGenerations) 하나와 알리미 하나를 둔다.
// 세대 캐시는 라이브와 같은 것을 쓴다. 세대 id 는 내용 뿌리의 절대 경로를 넣지 않으므로, 장면·테마·패키지 파일이 같은 작업 공간은
// 같은 세대를 얻고 빌더가 캐시의 것을 그대로 쓴다. 세대의 파일은 라이브의 Generations.file 이 같은 캐시에서 id 로 찾는다.
// 어느 작업 공간을 언제 시작하고 멈출지는 이 풀이 정하지 않는다(부르는 쪽의 몫이다).

export type GenerationPool = {
	/** 그 이름의 감시 빌드를 시작한다. 이미 시작한 이름이면 바로 ok 다. 의존성 설치는 첫 빌드가 한다 */
	start(o: { name: string; contentRoot: string }): Promise<{ ok: true } | { ok: false; message: string }>;
	/**
	 * 그 이름의 알림 스트림을 닫고 감시와 도는 빌드를 멈춘다. 시작하지 않은 이름이면 아무것도 하지 않는다.
	 * 감시를 닫다 던지면 그 감시를 기억하고 던진다. 그 이름의 다음 stop 과 풀의 close 가 다시 닫는다
	 */
	stop(o: { name: string }): Promise<void>;
	/** 따라잡기가 끝날 때까지 다시 열어도 감시 빌드를 시작하지 않는다. */
	pause(name: string, pin?: PinnedExperiment): Promise<void>;
	/** 세대와 덱·매체 관계를 함께 읽는다. 고정한 사본이면 검증한 원래 체크아웃과 커밋도 넘긴다. */
	read<T>(o: { name: string }, use: (current: GenerationsJson, root: string, frozen?: FrozenSource) => Promise<T>): Promise<T>;
	resume(name: string): Promise<void>;
	/**
	 * 그 이름의 첫 빌드를 기다린 뒤 마지막으로 성공한 세대와 마지막 빌드 시도의 결과를 준다.
	 * 시작하지 않은 이름이거나 기다리는 사이에 멈춘 이름이면 503 을 던진다(연 직후에 다른 요청이 그 이름을 밀어냈다.
	 * 화면을 다시 읽으면 다시 연다)
	 */
	current(o: { name: string }): Promise<GenerationsJson>;
	/** current와 같고, 그 세대의 장면 코드와 내용이 같은 커밋도 준다(Generations.withCommit). */
	withCommit(o: { name: string }): Promise<GenerationsJson & { commit: string | null }>;
	/** current와 같고, 그 세대가 지금 파일로 지은 것인지도 준다. source를 받으면 그 그림에 쓰는 파일만 본다. */
	settled(o: { name: string }, source?: SourceUse): Promise<GenerationsJson & { settled: boolean }>;
	/**
	 * 그 이름의 빌드 알림 스트림. 라이브의 알림과 같은 꼴이고, 붙으면 지금 세대부터 받는다. 작업 공간을 열지 않는다.
	 * 시작하지 않은 이름이면 본문 없는 204 다. 브라우저의 EventSource 는 204 를 받으면 다시 붙지 않는다
	 */
	events(o: { name: string }): Response;
	/** 조회만으로 작업 공간의 감시를 다시 시작하지 않는다. */
	eventRevision(name: string): string | undefined;
	/** 이미 열린 작업 공간에만 알린다. 읽기나 감시를 새로 시작하지 않는다. */
	publish(name: string, notice: Notice): void;
	/** 모든 작업 공간의 알림 스트림을 닫는다. 감시는 그대로 둔다. 서버가 끝나기 시작할 때 부른다 */
	closeStreams(): void;
	/** 모든 작업 공간을 멈추고(앞서 닫기에 실패한 감시도 다시 닫는다) 풀을 닫는다. 닫은 뒤의 start 는 시작하지 않고 ok: false 다 */
	close(): Promise<void>;
};

type Running = {
	generations: ReturnType<typeof createGenerations>;
	notifier: Notifier;
	files: ReturnType<typeof createWorkspaceRead>;
	restarted?: Promise<void>;
};

/** 시작하지 않았거나 멈춘 작업 공간의 세대를 청했다 */
const STOPPED = '작업 공간의 감시가 멈췄습니다. 화면을 다시 읽으면 이어집니다';

/** 닫은 풀에 시작을 청했다 */
const CLOSED = '허브가 끝나는 중이라 작업 공간의 감시를 시작하지 않습니다';

export function createGenerationPool(o: { settings: { hubRoot: string; cacheDir: string }; builderJs: string }): GenerationPool {
	const running = new Map<string, Running>();
	// 감시 한도에서 밀려난 이름과 아직 열지 않은 이름도 충돌 중일 수 있다.
	const paused = new Set<string>();
	const stopping = new Map<string, Promise<void>>();
	/** 닫기가 던진 감시. 이름의 표에서는 빠졌지만 감시가 남아 있을 수 있어, 그 이름의 다음 stop 과 풀의 close 가 다시 닫는다 */
	const unclosed = new Map<string, Pick<Generations, 'close'>[]>();
	let closed = false;

	const stop = async (name: string): Promise<void> => {
		const workspace = running.get(name);
		const closing = unclosed.get(name) ?? [];
		unclosed.delete(name);
		if (workspace !== undefined) {
			// 표에서 먼저 뺀다. 멈추는 동안 온 요청은 시작하지 않은 이름으로 본다(start 는 새로 시작한다)
			running.delete(name);
			workspace.notifier.close();
			closing.push(workspace.generations, { close: workspace.files.release });
		}
		const results = await Promise.allSettled(closing.map((generations) => generations.close()));
		const failed = closing.filter((_, i) => results[i]?.status === 'rejected');
		const reason = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')?.reason;
		if (failed.length === 0) return;
		unclosed.set(name, [...(unclosed.get(name) ?? []), ...failed]);
		throw reason;
	};

	async function current<T>(name: string, use: (snapshot: GenerationsJson, workspace: Running) => Promise<T>) {
		const workspace = running.get(name);
		if (!workspace) error(503, STOPPED);
		await workspace.restarted;
		const snapshot = await workspace.generations.current();
		if (running.get(name) !== workspace) error(503, STOPPED);
		return use(snapshot, workspace);
	}

	return {
		start: async ({ name, contentRoot }) => {
			if (closed) return { ok: false, message: CLOSED };
			if (running.has(name)) return { ok: true };
			const notifier = createNotifier();
			try {
				const generations = createGenerations({
					settings: { hubRoot: o.settings.hubRoot, contentRoot, cacheDir: o.settings.cacheDir },
					builderJs: o.builderJs,
					onBuild: (event) => notifier.publish(buildNotice(event)),
					onDeckChange: (ids) => notifier.publish({ event: 'decks', data: { revision: randomUUID(), ...deckTags(contentRoot, ids) } })
				}, paused.has(name));
				running.set(name, { generations, notifier, files: createWorkspaceRead(o.settings.hubRoot, contentRoot) });
				return { ok: true };
			} catch (cause) {
				notifier.close();
				return { ok: false, message: cause instanceof Error ? cause.message : String(cause) };
			}
		},
		stop: async ({ name }) => {
			const done = stop(name);
			stopping.set(name, done);
			try {
				await done;
			} finally {
				stopping.delete(name);
			}
		},
		pause: async (name, pin) => {
			paused.add(name);
			await stopping.get(name);
			if (unclosed.has(name)) await stop(name);
			const workspace = running.get(name);
			if (workspace) await Promise.all([workspace.generations.suspend(), workspace.files.pause(pin)]);
		},
		resume: async (name) => {
			if (!paused.has(name)) return;
			await running.get(name)?.files.release();
			const workspace = running.get(name);
			if (paused.delete(name) && workspace) {
				workspace.generations.restart();
				workspace.restarted = workspace.generations.idle();
			}
		},
		current: ({ name }) => current(name, async (snapshot) => snapshot),
		withCommit: ({ name }) => current(name, (_, { generations }) => generations.withCommit()),
		settled: ({ name }, source) => current(name, async (snapshot, { generations }) => ({ ...snapshot, settled: generations.settled(source) })),
		read: ({ name }, use) => current(name, (snapshot, workspace) =>
			workspace.files.read(snapshot, paused.has(name), (root, frozen) => use(snapshot, root, frozen))),
		publish: (name, notice) => running.get(name)?.notifier.publish(notice),
		eventRevision: (name) => running.get(name)?.notifier.revision(),
		events: ({ name }) => {
			const workspace = running.get(name);
			if (workspace === undefined) return new Response(null, { status: 204 });
			return workspace.notifier.subscribe(workspace.generations.current().then(greeting));
		},
		closeStreams: () => {
			for (const workspace of running.values()) workspace.notifier.close();
		},
		close: async () => {
			closed = true;
			// 도는 감시와, 앞서 닫기에 실패한 감시를 함께 닫는다
			const names = new Set([...running.keys(), ...unclosed.keys()]);
			await Promise.all([...names].map((name) => stop(name)));
		}
	};
}
