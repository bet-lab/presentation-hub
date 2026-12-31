import { readRefusal } from './comparison.wire.ts';
import { ThemeId } from './theme.values.ts';
import type { Input } from './theme-draft.wire.ts';

/** 테마를 오갈 때도 초안과 함께 둔다. 응답이 없을 때만 같은 번호와 원문을 다시 쓴다. */
export function candidateForm(api: string, from: string, tag: string | null) {
	const form = $state({
		id: '', name: '', tag, pending: false, problem: '', retry: '', saved: ''
	});
	function edited() {
		form.problem = form.retry = form.saved = '';
	}
	async function submit(input: Input, generation: string, height: number) {
		const id = form.id.trim();
		const name = form.name.trim();
		if (form.pending || form.saved) return;
		if (!ThemeId.parse(id)) {
			form.problem = 'ID는 영문 소문자와 숫자로 쓰고 단어는 하이픈으로 이어 주세요.';
			return;
		}
		const body = form.retry || JSON.stringify({ id, name, from, generation, height, tag: form.tag, input, number: crypto.randomUUID() });
		form.pending = true;
		form.problem = '';
		try {
			const result = await fetch(api, {
				method: 'POST', headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' },
				body, redirect: 'error', signal: AbortSignal.timeout(5 * 60_000)
			});
			const answer = await result.json();
			if (result.ok && answer?.id === id) {
				form.saved = id;
				form.retry = '';
			} else if (!result.ok && result.status < 500) {
				// 재시도가 외부 변경이나 권한에 막히면 앞선 저장의 결과는 아직 모른다.
				if (result.status !== 409 && result.status !== 403) form.retry = '';
				form.problem = result.status === 403 ? '쓰기 권한이 없습니다. 허브에서 편집할 수 있는지 확인해 주세요.'
					: readRefusal(answer) ?? '입력한 값과 원본을 확인하고 다시 저장해 주세요.';
			} else throw new Error();
		} catch {
			form.retry = body;
			form.problem = '저장 결과를 확인하지 못했습니다. 같은 요청으로 다시 시도해 주세요.';
		} finally {
			form.pending = false;
		}
	}
	return { form, edited, submit };
}
export type CandidateForm = ReturnType<typeof candidateForm>;
