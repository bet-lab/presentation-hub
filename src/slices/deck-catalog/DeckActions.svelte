<!-- 카드와 표의 줄이 함께 쓰는 동작이다. 복제와 내보내기는 자리가 모자라도 메뉴에 남는다. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import DownloadIcon from '@lucide/svelte/icons/download';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';

	let { id, tag, name, empty, workspace, editUrl, presentUrl, cite, requestExport, duplicate, rename, keep, remove }: {
		id: string;
		workspace?: string;
		/** 목록이 본 판의 태그. 없으면 무엇을 지우는지 확인할 수 없어 「지우기」를 두지 않는다 */
		tag?: string;
		name: string;
		/** 구간이 하나도 없다. 발표할 화면이 없어 「발표」를 끈다 */
		empty: boolean;
		editUrl(id: string): string;
		presentUrl(id: string): string;
		/** 에이전트용 주소를 복사한다. 읽기만 하는 곳에도 있다 */
		cite(id: string, name: string): void;
		/** 파일로 내보내는 창을 연다. 읽기만 하는 곳에도 있다 */
		requestExport(id: string, opener: HTMLElement): void;
		duplicate?: (id: string, name: string, opener: HTMLElement) => void;
		/** 파일 이름을 바꾸는 창을 연다. 라이브에만 있다 */
		rename?: (id: string, name: string, etag: string, opener: HTMLElement) => void;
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

	const copy = (opener: HTMLElement) => duplicate?.(id, name, opener);
	const download = (opener: HTMLElement) => requestExport(id, opener);
	const reasonId = $props.id();
	const reason = $derived(duplicate ? undefined : '현재 이 목록에서 덱을 만들 수 없습니다.');
	const TOUCH = '[@media(hover:none)]:h-11 [@media(hover:none)]:min-w-11';
</script>

{#if reason}<span hidden id={reasonId}>{reason}</span>{/if}
<div class="actions flex min-w-29 flex-1 items-center justify-end gap-1 [@media(hover:none)]:min-w-35">
	<Button variant="ghost" size="icon-sm" class="quick text-muted-foreground disabled:pointer-events-auto {TOUCH}" disabled={!!reason}
		aria-label={name + ' 복제'} aria-describedby={reason ? reasonId : undefined} title={reason ? '복제 · ' + reason : '복제'} onclick={(event) => copy(event.currentTarget)}>
		<CopyIcon aria-hidden="true" />
	</Button>
	<Button variant="ghost" size="icon-sm" class="quick text-muted-foreground {TOUCH}" aria-label={name + ' 내보내기'}
		title="내보내기" onclick={(event) => download(event.currentTarget)}>
		<DownloadIcon aria-hidden="true" />
	</Button>
	<DropdownMenu.Root onOpenChange={(open) => { if (open) picked = false; }}>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button {...props} bind:ref={menu} variant="ghost" size="icon-sm" class="text-muted-foreground {TOUCH}"
					aria-label={name + ' 메뉴'} data-deck-menu={id}>
					<EllipsisIcon aria-hidden="true" />
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="end" class="w-44 outline-none" onCloseAutoFocus={(event) => { if (picked) event.preventDefault(); }}>
			<DropdownMenu.Item class="data-disabled:pointer-events-auto {TOUCH}" disabled={!!reason} aria-describedby={reason ? reasonId : undefined} title={reason} onSelect={() => pick(copy)}>복제</DropdownMenu.Item>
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
			<DropdownMenu.Item class={TOUCH} onSelect={() => pick(download)}>내보내기…</DropdownMenu.Item>
			{#if tag && rename}
				<DropdownMenu.Item class={TOUCH} onSelect={() => pick((opener) => rename(id, name, tag, opener))}>파일 이름 바꾸기…</DropdownMenu.Item>
			{/if}
			<DropdownMenu.Item class={TOUCH} onSelect={() => cite(id, name)}>에이전트용 주소 복사</DropdownMenu.Item>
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

<style>
	/* 슬라이드 수와 비율, 최종본을 놓고 남은 실제 폭을 쓴다. */
	.actions {
		container: actions / inline-size;
	}
	@container actions (width < 11rem) {
		.actions :global(.quick) {
			display: none;
		}
	}
	@media (hover: none) {
		@container actions (width < 15rem) {
			.actions :global(.quick) {
				display: none;
			}
		}
	}
</style>
