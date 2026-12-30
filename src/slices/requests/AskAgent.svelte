<!-- 열린 요청이 있는 동안 목록 위에 두는 한 줄. 허브는 에이전트를 부르지 않으므로, 말해야 시작된다는 것과 보낼 말을 함께 준다. -->
<script lang="ts">
	import CopyIcon from '@lucide/svelte/icons/copy';
	import { writeClipboard } from '$hub-ui/parts/clipboard.ts';
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { askText } from './ask.client.ts';
	import type { RequestRow } from './request.client.ts';

	let { workspace, open }: { workspace: string | null; open: readonly RequestRow[] } = $props();

	async function copy(text: string) {
		try {
			await writeClipboard(text);
			showResult('보낼 말을 복사했습니다. 에이전트에게 붙여 넣으세요.');
		} catch {
			showFailure('클립보드에 담지 못했습니다.', () => void copy(text), '다시 복사');
		}
	}
</script>

<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border bg-muted px-3 py-2" data-request-ask>
	<p class="min-w-0 break-keep">열린 요청 {open.length}개는 에이전트에게 처리해 달라고 말해야 시작됩니다.</p>
	<Button variant="outline" class="[@media(hover:none)]:min-h-11" onclick={() => copy(askText(workspace, open))}><CopyIcon aria-hidden="true" />보낼 말 복사</Button>
</div>
