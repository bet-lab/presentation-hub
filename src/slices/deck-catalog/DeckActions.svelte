<!-- 카드와 표의 줄이 함께 쓰는 동작이다. 편집과 발표는 단추로 두고, 덱을 늘리거나 지우는 일은 메뉴에 둔다. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';

	let { id, tag, name, empty, workspace, editUrl, presentUrl, offline, duplicate, keep, remove }: {
		id: string;
		workspace?: string;
		/** 목록이 본 판의 태그. 없으면 무엇을 지우는지 확인할 수 없어 「지우기」를 두지 않는다 */
		tag?: string;
		name: string;
		/** 구간이 하나도 없다. 발표할 화면이 없어 「발표」를 끈다 */
		empty: boolean;
		editUrl(id: string): string;
		presentUrl(id: string): string;
		/** 구워 둔 파일을 받는 창을 연다. 작업 공간의 덱은 굽지 않아 없다 */
		offline?: (id: string, opener: HTMLElement) => void;
		duplicate?: (id: string, name: string, opener: HTMLElement) => void;
		/** 최종본으로 보관한다. 라이브에만 있다 */
		keep?: (id: string, title: string, opener: HTMLElement) => void;
		remove?: (id: string, name: string, etag: string, menu: HTMLElement) => void;
	} = $props();

	let menu = $state<HTMLElement | null>(null);
	/** 고른 동작이 초점을 옮긴다. 메뉴를 그냥 닫을 때만 단추로 돌아온다. */
	let picked = false;

	function pick(run: (menu: HTMLElement) => void) {
		if (!menu) return;
		picked = true;
		run(menu);
	}

	const TOUCH = '[@media(hover:none)]:h-11 [@media(hover:none)]:min-w-11';
</script>

<div class="flex shrink-0 items-center gap-1">
	<DropdownMenu.Root onOpenChange={(open) => { if (open) picked = false; }}>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button {...props} bind:ref={menu} variant="ghost" size="icon-sm" class="text-muted-foreground {TOUCH}"
					disabled={!offline && !duplicate && !remove} aria-label={name + ' 메뉴'} data-deck-menu={id}>
					<EllipsisIcon aria-hidden="true" />
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="end" class="w-44 outline-none" onCloseAutoFocus={(event) => { if (picked) event.preventDefault(); }}>
			<DropdownMenu.Item class={TOUCH} disabled={!duplicate} onSelect={() => pick((opener) => duplicate?.(id, name, opener))}>복제</DropdownMenu.Item>
			{#if duplicate}
				<DropdownMenu.Item class={TOUCH}>
					{#snippet child({ props })}
						<a {...props} href={workspace === undefined ? resolve('/(hub)/(live)/decks/[id]/edit?panel=deck&rename=1', { id })
							: resolve('/(hub)/w/[name]/decks/[id]/edit?panel=deck&rename=1', { name: workspace, id })}>덱 제목 변경</a>
					{/snippet}
				</DropdownMenu.Item>
			{/if}
			{#if tag && keep}
				<DropdownMenu.Item class={TOUCH} onSelect={() => pick((opener) => keep(id, name, opener))}>최종본으로 보관…</DropdownMenu.Item>
			{/if}
			{#if offline}
				<DropdownMenu.Item class={TOUCH} onSelect={() => pick((opener) => offline(id, opener))}>내보내기</DropdownMenu.Item>
			{/if}
			{#if tag}
				<DropdownMenu.Separator />
				<DropdownMenu.Item class={TOUCH} variant="destructive" disabled={!remove}
					onSelect={() => pick((opener) => remove?.(id, name, tag, opener))}>삭제</DropdownMenu.Item>
			{/if}
		</DropdownMenu.Content>
	</DropdownMenu.Root>
	<Button variant="outline" size="sm" class={TOUCH} href={editUrl(id)} data-testid="deck-edit-button" aria-label={name + ' 편집'}>편집</Button>
	<Button variant="outline" size="sm" class={TOUCH} title="최신 저장본으로 처음부터 발표 · 발표자 보기 P · 전체화면 F · 첫 넘김에 시계 시작" data-testid="deck-present"
		{...(empty ? { disabled: true, 'aria-label': name + ' 발표' }
			: { href: presentUrl(id), target: '_blank', rel: 'external noopener', 'aria-label': name + ' 발표 (새 탭)' })}>발표</Button>
</div>
