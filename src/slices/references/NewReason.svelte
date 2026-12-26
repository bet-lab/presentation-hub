<!-- 목록에 없는 이유를 적는 칸. 글을 적는 칸이 메모와 나란히 서지 않게 평소에는 단추로 접어 둔다. 연 칸은 누르려던 단추가 밀리지 않게 저절로 접지 않는다. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';

	let { disabled, add }: { disabled: boolean; add: (reason: string) => void } = $props();
	let open = $state(false);
	let typed = $state('');
	let field = $state<HTMLInputElement | null>(null);
	let opener = $state<HTMLElement | null>(null);

	async function unfold() {
		open = true;
		await tick();
		field?.focus();
	}

	/** 적던 글을 버리고 접는다. */
	async function cancel(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.isComposing) return;
		event.preventDefault();
		typed = '';
		open = false;
		await tick();
		opener?.focus();
	}

	function write() {
		const word = typed.trim().replace(/\s+/g, ' ');
		typed = '';
		if (word) add(word);
	}
</script>

{#if open}
	<form class="flex min-w-40 flex-1 gap-1" onsubmit={(event) => { event.preventDefault(); write(); field?.focus(); }}>
		<!-- 엔터뿐 아니라 칸을 떠날 때도 넣는다. 적다 만 이유가 저장에서 빠지지 않는다. -->
		<Input bind:ref={field} aria-label="새 이유" placeholder="짧은 이유" maxlength={40} autocomplete="off" {disabled}
			class="[@media(hover:none)]:h-11" bind:value={typed} onchange={write} onkeydown={cancel} />
		<Button type="submit" variant="outline" class="[@media(hover:none)]:min-h-11" {disabled}>추가</Button>
	</form>
{:else}
	<Button bind:ref={opener} variant="ghost" size="sm" class="text-muted-foreground first:-ml-2 [@media(hover:none)]:min-h-11" {disabled} onclick={unfold}>이유 추가</Button>
{/if}
