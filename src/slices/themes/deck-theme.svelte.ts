/** 덱의 테마를 바꾼 뒤 되돌릴 단추를 주고, 바꾸지 못했으면 이유와 다시 할 단추를 준다. */
import { SvelteMap } from 'svelte/reactivity';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { changeDeckTheme, checkTarget, checkThemeResult, lastThemeUndo, rememberThemeUndo, type ThemeChange } from './deck-theme.client.ts';
import type { DeckLanguage } from './theme-language.wire.ts';

/** 이름은 목록에 없는 테마면 id 다 */
type Named = { id: string; name: string; tag?: string | undefined };
/** 덱이 있는 공간과 그 공간의 테마 목록 주소. 라이브의 이름은 null 이다 */
type Space = { workspace: string | null; themes: string };
/** 누른 때의 공간과 덱과 테마. 저장이 끝나기 전에 화면이 다른 실험이나 덱으로 바뀌어도 이 덱만 고친다 */
type Job = { space: Space; url: string; title: string; target: NonNullable<ThemeChange['target']>; from: Named; to: Named; landed?: boolean };
type Result = { message: string; expected?: string; undo?: () => void; retry?: () => void; action?: string };

const undoing = ({ url }: Job) => 'deck-theme-undo:' + url;

/** settled 는 덱이 바뀌었거나 바뀌었을 수 있을 때 쓰는 테마를 다시 읽는다. */
export function deckThemes(settled: (theme: string) => Promise<unknown>, review: {
	exists(theme: string, themes: string): Promise<boolean>;
	current(job: Job): boolean;
	/** 원래 덱이 아직 열려 있어 다시 읽기를 시작했는지 알려 준다. */
	reload(job: Job): boolean;
	/** 그 언어의 덱에 테마를 새로 적용할 수 없는 까닭. 적용할 수 있으면 빈 글이다. */
	refusal(theme: string, language: DeckLanguage | undefined): string | Promise<string>;
}) {
	let running = $state.raw<Job>();
	const results = new SvelteMap<string, Result>();
	/** 다른 덱을 바꾸는 동안 알림에서 누른 되돌리기와 다시 시도. 앞의 것이 끝나면 차례로 한다 */
	const waiting: [Job, boolean, boolean][] = [];

	function forget({ workspace }: Space, deck: string) {
		const record = lastThemeUndo();
		if (record?.workspace === workspace && record.deck === deck) rememberThemeUndo(null);
	}

	function offer(job: Job, message: string) {
		const { space, url, title, target, from, to } = job;
		// 적용 뒤 제목과 장수가 바뀌어도 새 원문에서 테마만 되돌린다.
		const restore = () => {
			if (results.get(url)?.undo !== restore) return;
			results.delete(url);
			void change({ space, url, title, target: { id: target.id }, from: to, to: from }, true);
		};
		results.set(url, { message, expected: to.id, undo: restore });
		return restore;
	}

	function reconcile(space: Space, url: string, deck: string, title: string, using: string, name: (id: string) => string) {
		const result = results.get(url);
		if (result?.expected && result.expected !== using) {
			results.delete(url);
			hideResult('deck-theme:' + url);
			forget(space, deck);
		}
		if (result) return;
		const record = lastThemeUndo();
		if (!record || record.workspace !== space.workspace || record.deck !== deck) return;
		if (using !== record.to) {
			hideResult('deck-theme:' + url);
			return forget(space, deck);
		}
		const from = { id: record.from, name: name(record.from) };
		const to = { id: using, name: name(using) };
		offer({ space, url, title, target: { id: deck }, from, to }, `지금 ‘${to.name}’ 테마를 씁니다. 이전 테마는 ‘${from.name}’입니다.`);
	}

	function changed(job: Job) {
		const message = (job.landed ? '후보는 라이브에 반영됐습니다. ' : '') + checkTarget;
		if (job.landed) results.set(job.url, { message });
		const id = 'deck-theme:' + job.url;
		// 알림을 띄운 뒤에도 다른 덱으로 이동할 수 있다. 누른 알림이 닫힌 다음에 새 안내를 띄운다.
		const reload = () => {
			if (review.reload(job)) return true;
			queueMicrotask(() => showResult(`‘${job.title}’ 덱의 테마를 바꾸지 않았습니다. 해당 덱을 다시 열어 주세요.`, { id }));
			return false;
		};
		if (reload()) queueMicrotask(() => showFailure(message, reload, '다시 불러오기', id));
	}

	async function change(job: Job, undo = false, verify = false) {
		// 되돌리기는 알림에서 누르므로 그 덱의 테마가 화면에 없을 수 있다. 누른 알림은 걷히는 중이라 따로 띄운다.
		if (undo) showWorking(undoing(job), `‘${job.title}’ 덱을 ‘${job.to.name}’ 테마로 되돌리는 중입니다.`);
		if (running) {
			waiting.push([job, undo, verify]);
			return;
		}
		// 알림의 재시도도 지금 화면에서 같은 범위에 적용할 수 있어야 한다.
		results.delete(job.url);
		hideResult('deck-theme:' + job.url);
		if (!undo && !verify && !review.current(job)) changed(job);
		else {
			running = job;
			await save(job, undo, verify);
		}
		running = undefined;
		const next = waiting.shift();
		if (next) void change(...next);
	}

	async function save(job: Job, undo: boolean, verify: boolean) {
		const { space, url, title, from, to, target } = job;
		const id = 'deck-theme:' + url;
		const changeSet = { url, target, from: from.id, to: to.id };
		if (undo && !verify) {
			const exists = await review.exists(to.id, space.themes).catch(() => null);
			if (!exists) {
				hideResult(undoing(job));
				if (exists === null) {
					const message = '이전 테마를 확인하지 못했습니다.';
					const retry = () => void change(job, true);
					results.set(url, { message, retry });
					return showFailure(message, retry, '다시 시도', id);
				}
				forget(space, target.id);
				const message = '이전 테마가 삭제돼 되돌릴 수 없습니다.';
				results.set(url, { message });
				return showResult(message, { id });
			}
		}
		const outcome = verify ? await checkThemeResult(changeSet) : await changeDeckTheme({
			...changeSet, ...(!undo && { folderTag: to.tag, refusal: (language) => review.refusal(to.id, language) })
		});
		if (!outcome.ok && outcome.changed && !undo) {
			hideResult(undoing(job));
			return changed(job);
		}
		await settled(to.id);
		hideResult(undoing(job));
		if (!outcome.ok && !outcome.observed) {
			const message = (job.landed ? '후보는 라이브에 반영됐습니다. 덱 적용을 확인하지 못했습니다. ' : '') +
				(outcome.changed ? '저장 중에 덱이 바뀌었습니다.' : outcome.message);
			if (outcome.replaced || outcome.staleTheme) {
				if (outcome.replaced) forget(space, target.id);
				results.set(url, { message: undo ? '적용한 뒤 테마가 바뀌어 되돌릴 수 없습니다.' : message });
				return showFailure(message, () => review.reload(job), '다시 불러오기', id);
			}
			const retry = () => void change(job, undo, outcome.unread);
			const action = outcome.unread ? '다시 확인' : '다시 시도';
			if (undo || job.landed || outcome.unread) results.set(url, { message, retry, action });
			return showFailure(message, retry, job.landed && !outcome.unread ? '덱 적용 다시 시도' : action, id);
		}
		const observed = `‘${title}’ 덱은 지금 ‘${to.name}’ 테마를 씁니다. 누가 저장했는지는 확인할 수 없습니다.`;
		if (undo) {
			forget(space, target.id);
			results.set(url, { message: outcome.ok ? `이전에 쓰던 ‘${to.name}’ 테마로 되돌렸습니다.` : observed, expected: to.id });
			return showResult(outcome.ok ? `‘${title}’ 덱을 ‘${to.name}’ 테마로 되돌렸습니다.` : observed, { id });
		}
		rememberThemeUndo({ workspace: space.workspace, deck: target.id, from: from.id, to: to.id });
		const restore = offer(job, (outcome.ok ? `‘${to.name}’ 테마를 적용했습니다.` : observed) + ` 이전 테마는 ‘${from.name}’입니다.`);
		showResult(outcome.ok ? `‘${title}’ 덱에 ‘${to.name}’ 테마를 적용했습니다.` : observed, { id, action: { label: '되돌리기', run: restore } });
	}

	return {
		get busy() { return !!running; },
		result: (url: string) => results.get(url),
		/** 그 덱에 지금 적용하고 있는 테마의 id */
		applying: (url: string) => running?.url === url ? running.to.id : undefined,
		reconcile, change,
		/** 다시 고르면 끝난 실패 안내를 걷는다. 되돌리기는 다음 적용까지 남긴다. */
		dismiss(url: string) {
			if (running?.url === url || results.get(url)?.undo) return;
			results.delete(url);
			hideResult('deck-theme:' + url);
		}
	};
}
