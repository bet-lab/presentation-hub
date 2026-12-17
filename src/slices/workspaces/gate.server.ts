import { realpath } from 'node:fs/promises';
import { error } from '@sveltejs/kit';
import { chooseEviction } from './evict.decide.ts';
import { EvictWorkspace, OpenedWorkspace, RoomLeft } from './evict.model.ts';
import type { StartWorkspaceBuild, StopWorkspaceBuild } from './ports.ts';
import { OpenableWorkspace } from './worktree.model.ts';
import { OpenTurn, WatchLimit } from './evict.values.ts';
import { listWorktrees } from './worktrees.server.ts';
import { InvalidValue, WorkspaceName } from './workspace-name.values.ts';

// 주소의 작업 공간 이름을 워크트리 경로로 푸는 문. 이름을 경로에 잇지 않는다: 이름의 꼴을 보고, 워크트리 목록을 새로 읽어
// 같은 이름의 열 수 있는 항목을 찾을 때만 그 경로를 준다. 연 작업 공간은 감시 빌드를 돌리고, 그 수는 한도까지다.
// 한도에 찼으면 가장 오래 열지 않은 것(마지막으로 연 차례가 가장 이른 것)의 감시를 멈춘다. 차례는 open 마다 오르고
// 벽시계는 읽지 않는다. open 은 한 번에 하나만 돌아, 동시에 온 요청이 같은 것을 두 번 밀어내거나 한도를 넘기지 않는다.
// 닫은 문은 더 열지 않는다. 닫기 전에 줄 서 있던 open 도 닫힌 뒤에는 감시를 시작하지 않고 null 로 답한다.

export type WorkspaceGate = {
	/**
	 * 그 이름의 작업 공간을 열고(감시 빌드를 시작하거나 차례만 올리고) 이름과 실제 경로를 준다.
	 * 이름의 꼴이 틀리거나, 목록에 열 수 있는 항목으로 없거나, 목록을 읽지 못했거나, 감시 빌드를 시작하지 못하거나, 문이 닫혔으면 null 이다.
	 * 열려 있던 이름이 목록에서 사라졌으면 그 감시를 멈춘다. 목록을 읽지 못했을 때는 어느 감시도 건드리지 않는다
	 */
	open(name: string): Promise<{ name: string; path: string } | null>;
	/** 문을 닫고 연 작업 공간의 감시를 모두 멈춘다. 멈추지 못했던 감시도 다시 멈춘다 */
	close(): Promise<void>;
};

type Held = { workspace: OpenedWorkspace; path: string };

/** 경로를 다시 풀어 목록의 실제 경로와 같은지 본다. 목록을 읽은 뒤 폴더가 링크로 바뀌었거나 사라졌으면 false 다 */
const stillAt = async (path: string): Promise<boolean> => {
	try {
		return (await realpath(path)) === path;
	} catch {
		return false;
	}
};

export function createWorkspaceGate(
	o: { contentRoot: string; limit: number },
	ports: { start: StartWorkspaceBuild; stop: StopWorkspaceBuild }
): WorkspaceGate {
	const limit = WatchLimit.parse(o.limit);
	if (limit instanceof InvalidValue) throw new Error(`감시 한도는 1 이상의 정수여야 한다: ${o.limit}`);
	const held = new Map<string, Held>();
	/** 표에서 뺐지만 stop 포트가 던져 멈췄는지 모르는 이름. 닫을 때 다시 멈춘다 */
	const unstopped = new Set<string>();
	let turn = OpenTurn.NONE;
	let closed = false;
	/** open 과 close 를 한 줄로 세운다. 앞 일이 실패해도 다음 일은 돈다 */
	let queue: Promise<unknown> = Promise.resolve();
	const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
		const next = queue.then(work);
		queue = next.catch(() => undefined);
		return next;
	};

	/** 감시를 멈춘다. stop 포트가 던지면 로그에 적고 그 이름을 기억해 이어 간다(여는 요청을 실패로 만들지 않는다) */
	const stopNow = async (name: string): Promise<void> => {
		try {
			await ports.stop({ name });
			unstopped.delete(name);
		} catch (cause) {
			unstopped.add(name);
			console.error(`작업 공간 ${name} 의 감시를 멈추지 못했다:`, cause);
		}
	};

	const release = async (name: string): Promise<void> => {
		if (!held.delete(name)) return;
		await stopNow(name);
	};

	const openNow = async (raw: string, at: OpenTurn): Promise<{ name: string; path: string } | null> => {
		const name = WorkspaceName.parse(raw);
		if (closed || name instanceof InvalidValue) return null;
		const listed = await listWorktrees(o.contentRoot);
		if (closed) return null;
		// 목록을 읽지 못했으면 그 이름이 있는지 모른다. 열려 있던 감시는 그대로 두고 이번 요청만 열지 못한 것으로 답한다
		if (listed === null) return null;
		const entry = listed.find(
			(candidate): candidate is OpenableWorkspace => candidate instanceof OpenableWorkspace && candidate.name.equals(name)
		);
		const path = entry?.path.text;
		if (path === undefined || !(await stillAt(path))) {
			await release(name.text);
			return null;
		}
		const mine = held.get(name.text);
		if (mine !== undefined && mine.path === path) {
			mine.workspace = new OpenedWorkspace(name, at);
			return { name: name.text, path };
		}
		// 같은 이름이 다른 폴더를 가리키게 됐다(워크트리를 지우고 같은 이름으로 다시 만들었다). 앞 감시를 멈추고 새로 연다
		await release(name.text);
		for (;;) {
			const eviction = chooseEviction({ opened: [...held.values()].map((h) => h.workspace), limit });
			if (eviction instanceof RoomLeft) break;
			if (eviction instanceof EvictWorkspace) {
				await release(eviction.name.text);
				continue;
			}
			const unreachable: never = eviction;
			return unreachable;
		}
		// 밀어낸 뒤에 시작이 실패하면 밀린 것은 헛되이 멈춘 것이다. 시작 전에 밀어내야 한도를 넘지 않으므로 이 차례를 둔다
		if (closed) return null;
		const started = await ports.start({ name: name.text, contentRoot: path });
		if (!started.ok) {
			console.error(`작업 공간 ${name.text} 의 감시 빌드를 시작하지 못했다: ${started.message}`);
			return null;
		}
		held.set(name.text, { workspace: new OpenedWorkspace(name, at), path });
		// 다시 시작했으니 그 이름의 감시는 이제 표에 있다
		unstopped.delete(name.text);
		return { name: name.text, path };
	};

	return {
		open: (name) => {
			// 차례는 부른 때에 정한다. 일은 부른 차례대로 돌므로 같은 틱에 연달아 불러도 부른 차례가 여는 차례다
			turn = turn.next();
			const at = turn;
			return inTurn(() => openNow(name, at));
		},
		close: () => {
			// 닫음은 부른 때에 건다. 줄 서 있던 open 은 돌 때 이 표시를 보고 감시를 시작하지 않는다
			closed = true;
			return inTurn(async () => {
				for (const name of [...held.keys()]) await release(name);
				for (const name of [...unstopped]) await stopNow(name);
			});
		}
	};
}

/** 그 이름의 작업 공간을 열어 이름과 경로를 준다. 열 수 없으면 404 를 던진다 */
export async function requireWorkspace(gate: WorkspaceGate, name: string): Promise<{ name: string; path: string }> {
	const opened = await gate.open(name);
	if (opened === null) error(404, '작업 공간을 찾지 못했습니다');
	return opened;
}
