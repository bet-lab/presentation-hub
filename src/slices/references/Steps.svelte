<!-- 상세의 맨 아래 줄. 이유와 알림으로 판정 칸이 길어져도 넘기는 단추는 같은 자리에 있다. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';

	let { index, count, note, go }: {
		/** 목록에서 연 항목의 자리. 목록에 없으면 -1 */
		index: number;
		count: number;
		note: string;
		go: (index: number) => void;
	} = $props();
</script>

<div class="flex items-center justify-between gap-2 border-t border-border px-3 py-1.5">
	<span class="text-muted-foreground">{index >= 0 ? `항목 ${index + 1} / ${count}` : '선택한 항목'}{note}</span>
	<div class="flex gap-1">
		<Button variant="ghost" class="[@media(hover:none)]:min-h-11" disabled={index <= 0} onclick={() => go(index - 1)}>이전 항목</Button>
		<Button variant="ghost" class="[@media(hover:none)]:min-h-11" disabled={index >= count - 1} onclick={() => go(index + 1)}>다음 항목</Button>
	</div>
</div>
