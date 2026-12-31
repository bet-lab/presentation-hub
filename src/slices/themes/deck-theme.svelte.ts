/** 덱의 테마를 바꾼 뒤 되돌릴 단추를 주고, 바꾸지 못했으면 이유와 다시 할 단추를 준다. */
import { SvelteMap } from 'svelte/reactivity';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { changeDeckTheme, checkTarget, type ThemeChange } from './deck-theme.client.ts';
import type { DeckLanguage } from './theme-language.wire.ts';

/** 이름은 목록에 없는 테마면 id 다 */
type Named = { id: string; name: string; tag?: string | undefined };
/** 누른 때의 덱과 테마. 알림의 단추는 화면이 다른 덱으로 바뀐 뒤에도 이 덱만 고친다 */
type Job = { url: string; title: string; target: NonNullable<ThemeChange['target']>; from: Named; to: Named; landed?: boolean };
type Result = { message: string; undo?: () => void; retry?: () => void };

const undoing = ({ url }: Job) => 'deck-theme-undo:' + url;

/** settled 는 덱이 바뀌었거나 바뀌었을 수 있을 때 쓰는 테마를 다시 읽는다. */
export function deckThemes(settled: (theme: string) => Promise<unknown>, review: {
	current(job: Job): boolean;
	/** 원래 덱이 아직 열려 있어 다시 읽기를 시작했는지 알려 준다. */
	reload(job: Job): boolean;
	/** 그 언어의 덱에 테마를 새로 적용할 수 없는 까닭. 적용할 수 있으면 빈 글이다. */
	refusal(theme: string, language: DeckLanguage | undefined): string | Promise<string>;
}) {
	let running = $state.raw<Job>();
	const results = new SvelteMap<string, Result>();
	/** 다른 덱을 바꾸는 동안 알림에서 누른 되돌리기와 다시 시도. 앞의 것이 끝나면 차례로 한다 */
	const waiting: [Job, boolean][] = [];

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

	async function change(job: Job, undo = false) {
		// 되돌리기는 알림에서 누르므로 그 덱의 테마가 화면에 없을 수 있다. 누른 알림은 걷히는 중이라 따로 띄운다.
		if (undo) showWorking(undoing(job), `‘${job.title}’ 덱을 ‘${job.to.name}’ 테마로 되돌리는 중입니다.`);
		if (running) {
			waiting.push([job, undo]);
			return;
		}
		// 알림의 재시도도 지금 화면에서 같은 범위에 적용할 수 있어야 한다.
		if (!undo && !review.current(job)) changed(job);
		else {
			running = job;
			await save(job, undo);
		}
		running = undefined;
		const next = waiting.shift();
		if (next) void change(...next);
	}

	async function save(job: Job, undo: boolean) {
		const { url, title, from, to, target } = job;
		const id = 'deck-theme:' + url;
		const outcome = await changeDeckTheme({
			url, target, from: from.id, to: to.id,
			...(!undo && { folderTag: to.tag, refusal: (language) => review.refusal(to.id, language) })
		});
		if (!outcome.ok && outcome.changed && !undo) {
			hideResult(undoing(job));
			return changed(job);
		}
		await settled(to.id);
		hideResult(undoing(job));
		if (!outcome.ok) {
			const message = undo
				? '테마를 되돌리지 못했습니다. ' + (outcome.changed ? '저장 중에 덱이 바뀌었습니다.' : outcome.message)
				: (job.landed ? '후보는 라이브에 반영됐습니다. 덱 적용을 확인하지 못했습니다. ' : '') + outcome.message;
			if (outcome.replaced) {
				results.set(url, { message: undo ? '적용한 뒤 테마가 바뀌어 되돌릴 수 없습니다.' : '테마가 바뀌어 적용하지 않았습니다.' });
				return showFailure(message, () => review.reload(job), '다시 불러오기', id);
			}
			const retry = () => void change(job, undo);
			if (undo || job.landed) results.set(url, { message, retry });
			return showFailure(message, retry, job.landed && !undo ? '덱 적용 다시 시도' : '다시 시도', id);
		}
		const message = undo ? `‘${title}’ 덱을 ‘${to.name}’ 테마로 되돌렸습니다.` : `‘${title}’ 덱에 ‘${to.name}’ 테마를 적용했습니다.`;
		// 적용 뒤 장수가 바뀌어도 새 원문에서 테마만 되돌린다. 알림과 화면은 같은 한 번의 작업을 가리킨다.
		const back = { url, title, target: { id: target.id }, from: to, to: from };
		const restore = () => {
			if (results.get(url)?.undo !== restore) return;
			results.delete(url);
			void change(back, true);
		};
		results.set(url, undo ? { message: `이전 테마 ‘${to.name}’로 되돌렸습니다.` } : { message: `‘${to.name}’ 테마를 적용했습니다. 이전 테마는 ‘${from.name}’입니다.`, undo: restore });
		showResult(message, { id, action: undo ? undefined : { label: '되돌리기', run: restore } });
	}

	return {
		get busy() { return !!running; },
		result: (url: string) => results.get(url),
		/** 그 덱에 지금 적용하고 있는 테마의 id */
		applying: (url: string) => running?.url === url ? running.to.id : undefined,
		change
	};
}
