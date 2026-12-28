<!-- 상세와 묶음의 ⋯ 메뉴. 지우기는 확인 창이 없으므로 닫기 옆에 바로 두지 않고 메뉴에 둔다. -->
<script lang="ts">
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import { pathOf, remove, type Removal } from './removal.svelte.ts';
	import { usersOf, type RemovalCatalog } from './removal.wire.ts';

	type Version = { tag: string } | null;
	let { catalog, editor, leave, ...removal }: Omit<Removal, 'tag'> & {
		/** 화면이 받은 목록. 덱은 아는 화면만 준다. */
		catalog: Omit<RemovalCatalog, 'statements' | 'themes'> & {
			writable: boolean; tags: ReadonlyMap<string, string>; statements?: RemovalCatalog['statements']; links: { origins: Pick<RemovalCatalog, 'themes' | 'tokens'> } | null;
		};
		/** 따로 읽어 둔 파일. 목록보다 먼저 새 판을 받으므로 그 태그를 쓴다. */
		editor?: { base: Version; remote: Version; saving: boolean };
		/** 목록에서 빠지기 전에 보던 곳과 초점을 옮긴다. */
		leave: (menu: HTMLElement) => Promise<void>;
	} = $props();

	const reason = $props.id();
	const users = $derived(usersOf({ ...catalog, statements: catalog.statements ?? [], themes: [], ...catalog.links?.origins }, removal.target));
	const tag = $derived((editor?.remote ?? editor?.base)?.tag ?? catalog.tags.get(pathOf(removal.target)));
	let menu = $state<HTMLElement | null>(null);
	/** 메뉴를 그냥 닫을 때만 단추로 돌아온다. */
	let picked = false;

	async function pick() {
		if (!menu || !tag) return;
		picked = true;
		// 옮기는 사이 이 메뉴가 다음 참고의 것이 되므로 지울 것을 먼저 적어 둔다.
		const chosen = { ...removal, tag };
		await leave(menu);
		await remove(chosen);
	}
</script>

<DropdownMenu.Root onOpenChange={(open) => { if (open) picked = false; }}>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button {...props} bind:ref={menu} disabled={!catalog.writable || !tag || editor?.saving} variant="ghost" size="icon" aria-label={removal.name + ' 메뉴'}
				class="[@media(hover:none)]:size-11"><EllipsisIcon aria-hidden="true" /></Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="end" class={['outline-none', users ? 'w-64' : 'w-32']} aria-describedby={users ? reason : undefined}
		onCloseAutoFocus={(event) => { if (picked) event.preventDefault(); }}>
		<DropdownMenu.Item variant="destructive" class="[@media(hover:none)]:h-11" disabled={!!users} onSelect={pick}>삭제</DropdownMenu.Item>
		{#if users}<p id={reason} class="px-2 pt-0.5 pb-1.5 text-xs/relaxed wrap-anywhere break-keep text-muted-foreground">{users}에서 쓰고 있어 삭제할 수 없습니다.</p>{/if}
	</DropdownMenu.Content>
</DropdownMenu.Root>
