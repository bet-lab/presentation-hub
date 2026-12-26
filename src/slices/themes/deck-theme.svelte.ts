/** 덱의 테마를 바꾼 뒤 되돌릴 단추를 주고, 바꾸지 못했으면 이유와 다시 할 단추를 준다. */
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { changeDeckTheme } from './deck-theme.client.ts';

/** 이름은 목록에 없는 테마면 id 다 */
type Named = { id: string; name: string };
/** 누른 때의 덱과 테마. 알림의 단추는 화면이 다른 덱으로 바뀐 뒤에도 이 덱만 고친다 */
type Job = { url: string; title: string; from: Named; to: Named };

const undoing = ({ url }: Job) => 'deck-theme-undo:' + url;

/** settled 는 덱이 바뀌었거나 바뀌었을 수 있을 때 쓰는 테마를 다시 읽는다. */
export function deckThemes(settled: (theme: string) => Promise<unknown>) {
	let running = $state.raw<Job>();
	/** 다른 덱을 바꾸는 동안 알림에서 누른 되돌리기와 다시 시도. 앞의 것이 끝나면 차례로 한다 */
	const waiting: [Job, boolean][] = [];

	async function change(job: Job, undo = false) {
		// 되돌리기는 알림에서 누르므로 그 덱의 테마가 화면에 없을 수 있다. 누른 알림은 걷히는 중이라 따로 띄운다.
		if (undo) showWorking(undoing(job), `‘${job.title}’ 덱을 ‘${job.to.name}’ 테마로 되돌리는 중입니다.`);
		if (running) {
			waiting.push([job, undo]);
			return;
		}
		running = job;
		await save(job, undo);
		running = undefined;
		const next = waiting.shift();
		if (next) void change(...next);
	}

	async function save(job: Job, undo: boolean) {
		const { url, title, from, to } = job;
		const id = 'deck-theme:' + url;
		const outcome = await changeDeckTheme({ url, from: from.id, to: to.id });
		await settled(to.id);
		hideResult(undoing(job));
		if (!outcome.ok) return showFailure(outcome.message, () => void change(job, undo), '다시 시도', id);
		const back = { ...job, from: to, to: from };
		showResult(undo ? `‘${title}’ 덱을 ‘${to.name}’ 테마로 되돌렸습니다.` : `‘${title}’ 덱에 ‘${to.name}’ 테마를 적용했습니다.`, {
			id, action: undo ? undefined : { label: '되돌리기', run: () => void change(back, true) }
		});
	}

	return {
		get busy() { return !!running; },
		/** 그 덱에 지금 적용하고 있는 테마의 id */
		applying: (url: string) => running?.url === url ? running.to.id : undefined,
		change
	};
}
