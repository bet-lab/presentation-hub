<!-- 목록과 전체 보기에서 같은 명령을 쓴다. 섞여 있으면 두 방향 중 하나를 고른다. -->
<script lang="ts">
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import type { EditorPart } from './editor.client.ts';

	let { view, actions, aimed }: EditorPart & { aimed(): boolean } = $props();
	const selected = $derived(new Set(view.chosen));
	const excluded = $derived(view.deck.segments.filter((row) => selected.has(row.id) && row.skip).length);
	const mixed = $derived(excluded > 0 && excluded < selected.size);
	const item = '[@media(hover:none)]:min-h-11';

	function change(skip: true | null) {
		const now = actions.current();
		if (!now.writable || !aimed()) return;
		actions.commit({ kind: 'setSkip', ids: now.chosen, skip });
	}
</script>

{#if excluded < selected.size}
	<DropdownMenu.Item class={item} disabled={!view.writable} onSelect={() => change(true)}>
		<EyeOff aria-hidden="true" />{mixed ? '모두 발표·내보내기에서 제외' : '발표·내보내기에서 제외'}
	</DropdownMenu.Item>
{/if}
{#if excluded}
	<DropdownMenu.Item class={item} disabled={!view.writable} onSelect={() => change(null)}>
		<Eye aria-hidden="true" />{mixed ? '모두 다시 포함' : '다시 포함'}
	</DropdownMenu.Item>
{/if}
