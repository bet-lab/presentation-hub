import type { Stats } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { error } from '@sveltejs/kit';
import { chooseEviction } from './evict.decide.ts';
import { EvictWorkspace, NoRoom, OpenedWorkspace, RoomLeft } from './evict.model.ts';
import type { StartWorkspaceBuild, StopWorkspaceBuild } from './ports.ts';
import { OpenableWorkspace } from './worktree.model.ts';
import { OpenTurn, WatchLimit } from './evict.values.ts';
import { isMissing, listWorktrees } from './worktrees.server.ts';
import { InvalidValue, WorkspaceName } from './workspace-name.values.ts';

// 주소의 작업 공간 이름을 워크트리 경로로 푸는 문. 이름을 경로에 잇지 않는다: 이름의 꼴을 보고, 워크트리 목록을 새로 읽어
// 같은 이름의 열 수 있는 항목을 찾을 때만 그 경로를 준다. 연 작업 공간은 감시 빌드를 돌리고, 그 수는 한도까지다.
// 한도에 찼으면 가장 오래 열지 않은 것(마지막으로 연 차례가 가장 이른 것)의 감시를 멈춘다. 차례는 open 마다 오르고
// 벽시계는 읽지 않는다. open 은 한 번에 하나만 돌아, 동시에 온 요청이 같은 것을 두 번 밀어내거나 한도를 넘기지 않는다.
// 멈추기가 던져 멈췄는지 모르는 감시도 자리를 차지한다. 새 감시를 시작하기 전에 그것을 다시 멈춰 보고, 그래도 자리가 없거나 여는
// 이름의 앞 감시가 그런 것이면 새로 열지 않고 null 로 답한다. 그래서 시작했고 멈춤이 확인되지 않은 감시는 한도를 넘지 않는다.
// 닫은 문은 더 열지 않는다. 닫기 전에 줄 서 있던 open 도, 돌던 도중에 닫힌 open 도 닫힌 뒤에는 감시를 시작하지 않고 null 로 답한다.
// 닫혔는지는 목록을 읽은 뒤와 폴더를 본 뒤에 다시 보고, 마지막으로 시작 바로 앞에서 기다림 없이 본다.
// 시작을 부른 뒤에 닫힌 감시는 닫기가 멈춘다(닫기는 그 open 뒤에 돈다).

export type WorkspaceGate = {
	/**
	 * 그 이름의 작업 공간을 열고(감시 빌드를 시작하거나 차례만 올리고) 이름과 실제 경로를 준다.
	 * 이름의 꼴이 틀리거나, 목록에 열 수 있는 항목으로 없거나, 목록을 읽지 못했거나, 감시 빌드를 시작하지 못하거나, 문이 닫혔으면 null 이다.
	 * 멈추지 못한 감시로 자리가 찼거나 그 이름의 앞 감시를 멈추지 못했으면(다시 멈춰 봐도) 다른 감시를 밀어내지 않고 null 이다.
	 * 열려 있던 이름이 목록에서 사라졌거나, 목록을 읽은 뒤 그 폴더가 사라졌거나 링크로 바뀌었으면 그 감시를 멈춘다. 목록을 읽지 못했을
	 * 때와, 목록을 읽은 뒤 그 폴더를 권한 등으로 다시 읽지 못했을 때는 어느 감시도 건드리지 않는다.
	 * 새 감시는 시작 바로 앞에서 그 폴더를 한 번 더 보고, 처음 본 것과 다르면 시작하지 않고 null 이다
	 */
	open(name: string): Promise<{ name: string; path: string } | null>;
	/** 이름과 폴더를 같은 절차로 확인하되 감시를 시작하거나 차례를 올리지 않는다. 감시가 없는 폴더도 찾는다. */
	lookup(name: string): Promise<{ name: string; path: string } | null>;
	/** 사라진 작업 사본의 감시와 알림을 닫는다. 같은 이름을 다시 열기 전에 끝나야 한다. */
	forget(name: string): Promise<void>;
	/** 문을 닫고 연 작업 공간의 감시를 모두 멈춘다. 멈추지 못했던 감시도 다시 멈춘다 */
	close(): Promise<void>;
};

/**
 * 연 작업 공간. path 는 연 폴더의 실제 경로이고, mark 는 그때 본 폴더와 그 안의 .git 의 파일 식별 정보다. 같은 이름이 다른 폴더를
 * 가리키게 됐는지를 경로 글과 이것으로 함께 가린다. 요청이 없는 동안은 보지 않고 다음 open 에서만 본다
 */
type Held = { workspace: OpenedWorkspace; path: string; mark: string };

/** 목록을 읽은 뒤 그 자리의 폴더가 사라졌거나 링크로 바뀌었다 */
const GONE = Symbol('gone');
/** 그 자리를 권한이나 입출력 오류로 읽지 못했다. 있는지 모른다 */
type Unreadable = { readonly unreadable: unknown };

/** 폴더와 그 안의 .git 의 파일 식별 정보. 같은 경로라도 지우고 다시 만들면 달라진다 */
const markOf = (s: Stats): string => `${s.dev}:${s.ino}:${s.birthtimeMs}`;

/**
 * 목록의 실제 경로를 다시 본다. 그대로 그 자리에 폴더가 있으면 폴더와 그 안의 .git 의 파일 식별 정보를 준다.
 * 사라졌거나(ENOENT 등) 링크로 바뀌었으면 GONE 이고, 읽지 못했으면(EACCES, EIO 등) 그 오류다
 */
const lookAt = async (path: string): Promise<string | typeof GONE | Unreadable> => {
	try {
		if ((await realpath(path)) !== path) return GONE;
		const [folder, dotGit] = await Promise.all([stat(path), stat(join(path, '.git'))]);
		return `${markOf(folder)} ${markOf(dotGit)}`;
	} catch (cause) {
		return isMissing(cause) ? GONE : { unreadable: cause };
	}
};

export function createWorkspaceGate(
	o: { contentRoot: string; limit: number },
	ports: {
		start: StartWorkspaceBuild;
		stop: StopWorkspaceBuild;
		beforeStart?: (name: string, contentRoot: string) => Promise<void>;
	}
): WorkspaceGate {
	const limit = WatchLimit.parse(o.limit);
	if (limit instanceof InvalidValue) throw new Error(`감시 한도는 1 이상의 정수여야 한다: ${o.limit}`);
	const held = new Map<string, Held>();
	/**
	 * 표에서 뺐지만 stop 포트가 던져 멈췄는지 모르는 감시. 아직 돌 수 있으므로 한도의 자리를 차지한다.
	 * 새 감시를 시작하기 전과 닫을 때 다시 멈춘다
	 */
	const unstopped = new Map<string, WorkspaceName>();
	let turn = OpenTurn.NONE;
	let closed = false;
	/** open 과 close 를 한 줄로 세운다. 앞 일이 실패해도 다음 일은 돈다 */
	let queue: Promise<unknown> = Promise.resolve();
	const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
		const next = queue.then(work);
		queue = next.catch(() => undefined);
		return next;
	};

	/** 감시를 멈춘다. stop 포트가 던지면 로그에 적고 그 이름을 멈추지 못한 것으로 기억한다(던지지 않는다) */
	const stopNow = async (name: WorkspaceName): Promise<void> => {
		try {
			await ports.stop({ name: name.text });
			unstopped.delete(name.text);
		} catch (cause) {
			unstopped.set(name.text, name);
			console.error(`작업 공간 ${name.text} 의 감시를 멈추지 못했다:`, cause);
		}
	};

	const release = async (name: WorkspaceName): Promise<void> => {
		if (!held.delete(name.text)) return;
		await stopNow(name);
	};

	const openNow = async (raw: string, at: OpenTurn | 'lookup'): Promise<{ name: string; path: string } | null> => {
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
		const look = path === undefined ? GONE : await lookAt(path);
		// 폴더를 보는 사이에 닫혔으면 연 것으로 답하지 않는다. 열려 있던 감시는 닫기가 멈춘다
		if (closed) return null;
		if (path === undefined || look === GONE) {
			await release(name);
			return null;
		}
		// 다시 볼 때 읽지 못했으면 그 폴더가 있는지 모른다. 목록을 읽지 못했을 때와 같이 감시는 두고 이번 요청만 열지 못한 것으로 답한다
		if (typeof look !== 'string') {
			console.error(`작업 공간 ${name.text} 의 폴더를 다시 읽지 못했다:`, look.unreadable);
			return null;
		}
		const mine = held.get(name.text);
		if (mine !== undefined && mine.path === path && mine.mark === look) {
			if (at !== 'lookup') mine.workspace = new OpenedWorkspace(name, at);
			return { name: name.text, path };
		}
		// 같은 이름이 다른 폴더를 가리키게 됐다(워크트리를 지우고 같은 이름으로 다른 곳에, 또는 같은 경로에 다시 만들었다).
		// 앞 감시를 멈추고 새로 연다. 새 감시의 첫 빌드가 끝나기 전에는 앞 워크트리의 세대를 주지 않는다
		await release(name);
		// 뒤늦은 그림 요청은 앞 감시의 세대를 쓰지도, 사라진 감시를 되살리지도 않는다.
		if (at === 'lookup') return { name: name.text, path };
		// 시작 때 쓰기 권한이 없어 복구하지 못한 작업 공간도 있다. 확인 뒤에 폴더를 다시 대조한다.
		try {
			await ports.beforeStart?.(name.text, path);
		} catch {
			return null;
		}
		// 새 감시를 시작하기 전에 멈추지 못한 감시를 다시 멈춰 본다
		for (const stuck of [...unstopped.values()]) await stopNow(stuck);
		// 그 이름의 앞 감시가 아직 돌 수 있다. 같은 이름의 감시를 둘 돌리지 않는다
		if (unstopped.has(name.text)) {
			console.error(`작업 공간 ${name.text} 의 앞 감시를 멈추지 못해 새로 열지 않는다`);
			return null;
		}
		for (;;) {
			const eviction = chooseEviction({ opened: [...held.values()].map((h) => h.workspace), unstopped: [...unstopped.values()], limit });
			if (eviction instanceof RoomLeft) break;
			if (eviction instanceof EvictWorkspace) {
				await release(eviction.name);
				continue;
			}
			// 멈추지 못한 감시로 자리가 찼다. 연 것을 밀어내도 자리가 나지 않으므로 밀어내지 않는다
			if (eviction instanceof NoRoom) {
				console.error(`감시 한도 ${limit.count} 가 멈추지 못한 감시로 차서 작업 공간 ${name.text} 을 열지 않는다`);
				return null;
			}
			const unreachable: never = eviction;
			return unreachable;
		}
		// 밀어낸 뒤에 시작이 실패하면 밀린 것은 헛되이 멈춘 것이다. 시작 전에 밀어내야 한도를 넘지 않으므로 이 차례를 둔다.
		// 감시를 멈추느라 기다린 사이(빌더가 끝나기까지 몇 초가 걸릴 수 있다)에 그 폴더가 바뀌었을 수 있다. 시작 바로 앞에서 다시 보고,
		// 처음 본 것과 다르면(사라졌다, 링크로 바뀌었다, 다시 만들어졌다, 읽지 못했다) 이번 요청은 열지 않는다. 다음 요청이 목록을 새로 읽는다
		const again = await lookAt(path);
		// 닫혔는지는 기다림을 모두 지난 뒤, 시작 바로 앞에서 본다. 이 줄과 시작 사이에는 기다림을 두지 않는다
		if (closed) return null;
		if (again !== look) {
			console.error(`작업 공간 ${name.text} 의 폴더가 여는 사이에 바뀌어 열지 않는다`);
			return null;
		}
		const started = await ports.start({ name: name.text, contentRoot: path });
		if (!started.ok) {
			console.error(`작업 공간 ${name.text} 의 감시 빌드를 시작하지 못했다: ${started.message}`);
			return null;
		}
		held.set(name.text, { workspace: new OpenedWorkspace(name, at), path, mark: look });
		return { name: name.text, path };
	};

	return {
		open: (name) => {
			// 차례는 부른 때에 정한다. 일은 부른 차례대로 돌므로 같은 틱에 연달아 불러도 부른 차례가 여는 차례다
			turn = turn.next();
			const at = turn;
			return inTurn(() => openNow(name, at));
		},
		lookup: (name) => inTurn(() => openNow(name, 'lookup')),
		forget: (raw) => inTurn(async () => {
			const name = WorkspaceName.parse(raw);
			if (name instanceof InvalidValue) throw new Error('작업 공간 이름을 확인하세요.');
			if (unstopped.has(raw)) await stopNow(name);
			await release(name);
			if (unstopped.has(raw)) throw new Error('작업 공간 감시를 멈추지 못했습니다.');
		}),
		close: () => {
			// 닫음은 부른 때에 건다. 줄 서 있던 open 은 돌 때 이 표시를 보고 감시를 시작하지 않는다
			closed = true;
			return inTurn(async () => {
				for (const { workspace } of [...held.values()]) await release(workspace.name);
				for (const stuck of [...unstopped.values()]) await stopNow(stuck);
			});
		}
	};
}

/** 그 이름의 작업 공간을 찾아 이름과 경로를 준다. 기본은 감시도 연다. 찾거나 열 수 없으면 404 를 던진다. */
export async function requireWorkspace(gate: WorkspaceGate, name: string, action: 'open' | 'lookup' = 'open'): Promise<{ name: string; path: string }> {
	const opened = await gate[action](name);
	if (opened === null) error(404, '작업 공간을 찾지 못했습니다');
	return opened;
}
