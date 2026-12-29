<!-- 쓰기가 잠겼을 때도 읽은 그림의 번호, 자료와 위치를 에이전트에게 건넬 수 있다. -->
<script lang="ts">
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { pointLabel } from './point-label.client.ts';
	import type { PictureFocus } from './reference-request.client.ts';

	let { reference, text, focus }: { reference: string; text: string; focus?: PictureFocus } = $props();
	const message = $derived([reference, text, ...(focus?.marks.map(pointLabel) ?? []), ...(focus ? [JSON.stringify(focus)] : [])].join('\n'));
	let manual = $state(false);

	/** 복사 권한을 거절하면 같은 내용을 직접 선택할 수 있게 한다. */
	async function copy() {
		try {
			await navigator.clipboard.writeText(message);
			showResult('요청 글을 복사했습니다.');
		} catch {
			manual = true;
		}
	}
</script>

<Button variant="outline" class="[@media(hover:none)]:min-h-11" disabled={!text.trim()} onclick={copy}>글 복사</Button>
{#if manual}<p class="max-h-48 overflow-auto text-xs whitespace-pre-wrap wrap-anywhere select-all" role="status">{message}</p>{/if}
