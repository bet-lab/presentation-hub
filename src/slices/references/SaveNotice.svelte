<!-- 412와 재조회에서 발견한 차이를 같은 선택지로 해결한다. -->
<script lang="ts" generics="T, P">
	import type { Editor } from './editor.svelte.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';

	let { editor, describe, valid = true, hint, submit }: {
		editor: Editor<T, P>; describe: (value: T) => string; valid?: boolean; hint?: string | undefined;
		submit?: (approved?: string) => void;
	} = $props();
</script>

{#snippet unlock()}
	{#if !editor.writable}<Button variant="outline" onclick={() => editor.reload()}>다시 불러오기</Button>{/if}
{/snippet}

{#if editor.saving}
	<p role="status">저장 중</p>
{:else if editor.readError}
	<p role="alert">{editor.readError}</p>
	<Button variant="outline" onclick={() => editor.reload()}>다시 불러오기</Button>
{:else if editor.remote}
	{@const other = editor.remote}
	<p role="alert">{editor.failure || '다른 곳에서 변경했습니다.'} 저장된 값은 {describe(other.value)}입니다.</p>
	<div class="flex flex-wrap gap-1">
		<Button variant="outline" onclick={() => editor.discard()}>저장된 값 쓰기</Button>
		<Button aria-describedby={hint} disabled={!editor.editable || !valid} onclick={() => (submit ?? editor.submit)(other.tag)}>내가 쓴 값 저장</Button>
		{@render unlock()}
	</div>
{:else if editor.failure}
	<p role="alert">{editor.failure}</p>
	{#if editor.writable}
		<Button aria-describedby={hint} variant="outline" disabled={!editor.editable || !valid} onclick={() => (submit ?? editor.submit)()}>다시 시도</Button>
	{/if}
	{@render unlock()}
{:else if editor.saved}
	<p role="status" class="text-muted-foreground">저장됨</p>
{/if}
