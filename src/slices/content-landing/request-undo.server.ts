/** 알림을 띄운 창이 사라져 닫힘을 알리지 못한 경우의 한도. 숨겨진 창은 타이머가 드물게 돈다. */
const DISCONNECTED = 120_000;
type Workspace = string | undefined;
const key = (name: Workspace, path: string) => JSON.stringify([name, path]);

/** 이 허브에서 삭제까지 마친 알림만 기억한다. 알림의 수명은 되돌릴 권한이나 파일을 바꾸지 않는다. */
export function createUndoNotices(ended: (name: Workspace, path: string) => void) {
	const waiting = new Map<string, { commit: string; timer: NodeJS.Timeout }>();

	/** 복구했거나 다시 지운 경우에는 파일을 바꾼 쪽에서 한 번만 알린다. */
	function finish(name: Workspace, path: string) {
		const id = key(name, path);
		const entry = waiting.get(id);
		if (!entry) return;
		clearTimeout(entry.timer);
		waiting.delete(id);
	}
	function dismiss(name: Workspace, path: string) {
		finish(name, path);
		ended(name, path);
	}

	return {
		begin(name: Workspace, path: string, commit: string) {
			finish(name, path);
			const timer = setTimeout(() => dismiss(name, path), DISCONNECTED).unref();
			waiting.set(key(name, path), { commit, timer });
		},
		open: (name: Workspace, path: string) => waiting.has(key(name, path)),
		update(name: Workspace, path: string, commit: string, state: 'open' | 'closed') {
			const entry = waiting.get(key(name, path));
			if (entry?.commit !== commit) return false;
			if (state === 'open') entry.timer.refresh();
			else dismiss(name, path);
			return true;
		},
		finish
	};
}
