<!-- 편집 화면과 버전 고르기 화면의 머리줄에 놓는 단추. 무엇을 보관할지는 화면이 건네고, 창은 여기서 연다. -->
<script lang="ts">
	import BadgeCheck from '@lucide/svelte/icons/badge-check';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import KeepDialog from './KeepDialog.svelte';

	let { deck, tag, icon = false, disabled = false, variant = 'ghost', class: className = '' }: {
		deck: { id: string; title: string };
		/** 미룬 저장을 마친 판의 태그. 저장하지 못했으면 null 이다 */
		tag(signal: AbortSignal): Promise<string | null>;
		disabled?: boolean;
		icon?: boolean;
		variant?: 'ghost' | 'outline';
		class?: string;
	} = $props();
	let dialog: KeepDialog;
</script>

<Button {variant} {disabled} size={icon ? 'icon-sm' : 'default'} aria-label="최종본" title={icon ? '최종본' : undefined} class={className} aria-haspopup="dialog" data-keep-final
	onclick={(event) => dialog.show({ ...deck, tag }, event.currentTarget)}>
	{#if icon}<BadgeCheck aria-hidden="true" />{:else}최종본{/if}
</Button>
<KeepDialog bind:this={dialog} />
