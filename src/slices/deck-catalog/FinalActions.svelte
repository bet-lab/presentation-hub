<!-- 최종본 하나로 할 수 있는 일. 발표는 단추로 두고 나머지는 메뉴에 둔다. -->
<script lang="ts">
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import { sizeText } from './final-text.client.ts';
	import type { FinalRow } from './final.wire.ts';

	let { final, copy, rename, remove }: {
		final: FinalRow;
		/** 셋은 쓸 수 있을 때만 있다 */
		copy?: (final: FinalRow, opener: HTMLElement) => void;
		rename?: (final: FinalRow, opener: HTMLElement) => void;
		remove?: (final: FinalRow, menu: HTMLElement) => void;
	} = $props();

	let menu = $state<HTMLElement | null>(null);
	/** 고른 동작이 초점을 옮긴다. 메뉴를 그냥 닫을 때만 단추로 돌아온다. */
	let picked = false;

	function pick(run: ((final: FinalRow, menu: HTMLElement) => void) | undefined) {
		if (!menu || !run) return;
		picked = true;
		run(final, menu);
	}

	const TOUCH = '[@media(hover:none)]:h-11 [@media(hover:none)]:min-w-11';
</script>

<div class="flex shrink-0 items-center gap-1">
	<DropdownMenu.Root onOpenChange={(open) => { if (open) picked = false; }}>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button {...props} bind:ref={menu} variant="ghost" size="icon-sm" class="text-muted-foreground {TOUCH}"
					aria-label={final.name + ' 메뉴'} data-deck-menu={final.id}>
					<EllipsisIcon aria-hidden="true" />
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="end" class="w-48 outline-none" collisionPadding={8} onCloseAutoFocus={(event) => { if (picked) event.preventDefault(); }}>
			<DropdownMenu.Item class={TOUCH}>
				{#snippet child({ props })}
					<a {...props} href={resolve('/finals/[id]?download', { id: final.id })} download>
						내려받기<span class="ml-auto text-2xs text-muted-foreground tabular-nums">{sizeText(final.size)}</span>
					</a>
				{/snippet}
			</DropdownMenu.Item>
			<DropdownMenu.Item class={TOUCH}>
				{#snippet child({ props })}
					<a {...props} href={resolve('/finals/[id]?download&notes=off', { id: final.id })} download>발표자 노트 빼고 내려받기</a>
				{/snippet}
			</DropdownMenu.Item>
			<DropdownMenu.Item class={TOUCH} disabled={!copy} onSelect={() => pick(copy)}>새 덱으로 만들기…</DropdownMenu.Item>
			<DropdownMenu.Item class={TOUCH} disabled={!rename} onSelect={() => pick(rename)}>이름 바꾸기…</DropdownMenu.Item>
			<DropdownMenu.Separator />
			<DropdownMenu.Item class={TOUCH} variant="destructive" disabled={!remove} onSelect={() => pick(remove)}>삭제</DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
	<Button variant="outline" size="sm" class={TOUCH} href={resolve('/finals/[id]', { id: final.id })} target="_blank" rel="external noopener"
		aria-label={final.name + ' 발표 (새 탭)'} data-testid="final-present">발표</Button>
</div>
