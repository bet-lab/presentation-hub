<!--
	덱 목록의 뼈대. 목록을 받는 데 오래 걸릴 때만 띄운다. 지금 꼴(카드 격자나 표)의 자리를 그 꼴과 같은 칸과 줄로 잡는다. 카드는
	경고 없는 덱의 카드와, 표의 줄은 경고 없는 덱의 줄과 높이가 같아, 목록이 오면 배치가 밀리지 않는다.
-->
<script lang="ts">
	import { Skeleton } from '$hub-ui/ui/skeleton/index.ts';
	import * as Table from '$hub-ui/ui/table/index.ts';
	import { ListForm } from './list-view.values.ts';

	let { form, live }: { form: ListForm; live: boolean } = $props();

	const PLACES = Array.from({ length: 8 }, (_, index) => index);
	// 표는 DeckTable 과 같은 폭(896px, 672px)에서 열을 줄인다
	const WIDE = '@max-4xl:hidden';
	const MIDDLE = '@max-2xl:hidden';
	const HEAD = 'h-(--spacing-row) [@media(hover:none)]:h-12 border-r px-3 last:border-r-0';
	const CELL = 'border-r px-3 py-0 last:border-r-0';
</script>

<p role="status" class="sr-only">덱 목록을 불러오는 중입니다.</p>
<div aria-busy="true" aria-hidden="true" data-testid="deck-skeleton" data-form={form.name}>
	{#if form === ListForm.TABLE}
		<div class="@container"><Table.Root class="table-fixed border-b">
			<Table.Header class="bg-muted **:data-[slot=skeleton]:bg-muted-foreground/30">
				<Table.Row class="hover:bg-transparent">
					<Table.Head class="{HEAD} pl-(--spacing-page)"><Skeleton class="h-2.5 w-10" /></Table.Head>
					<Table.Head class="{HEAD} {WIDE} w-36"><Skeleton class="h-2.5 w-6" /></Table.Head>
					<Table.Head class="{HEAD} {MIDDLE} w-26"><Skeleton class="h-2.5 w-12" /></Table.Head>
					<Table.Head class="{HEAD} {WIDE} w-24"><Skeleton class="h-2.5 w-10" /></Table.Head>
					<Table.Head class="{HEAD} {WIDE} w-24"><Skeleton class="h-2.5 w-8" /></Table.Head>
					<Table.Head class="{HEAD} {MIDDLE} w-16"><Skeleton class="ml-auto h-2.5 w-6" /></Table.Head>
					{#if live}<Table.Head class="{HEAD} {MIDDLE} w-16"><Skeleton class="ml-auto h-2.5 w-8" /></Table.Head>{/if}
					<Table.Head class="{HEAD} {MIDDLE} w-16"><Skeleton class="ml-auto h-2.5 w-6" /></Table.Head>
					<Table.Head class="{HEAD} w-28 pr-(--spacing-page) [@media(hover:none)]:w-36"><Skeleton class="h-2.5 w-8" /></Table.Head>
				</Table.Row>
			</Table.Header>
			<Table.Body>
				{#each PLACES as place (place)}
					<Table.Row class="h-row hover:bg-transparent [@media(hover:none)]:h-11">
						<Table.Cell class="{CELL} py-1.5 pl-(--spacing-page) [@media(hover:none)]:pt-3">
							<div class="flex h-lh items-center"><Skeleton class="h-3 w-3/5" /></div>
							<div class="mt-0.5 flex h-lh items-center text-2xs {live ? '' : '@2xl:hidden'}"><Skeleton class="h-2.5 w-12" /></div>
						</Table.Cell>
						<Table.Cell class="{CELL} {WIDE}"><Skeleton class="h-3 w-24" /></Table.Cell>
						<Table.Cell class="{CELL} {MIDDLE}"><Skeleton class="h-3 w-12" /></Table.Cell>
						<Table.Cell class="{CELL} {WIDE}"><Skeleton class="h-3 w-14" /></Table.Cell>
						<Table.Cell class="{CELL} {WIDE}"><Skeleton class="h-3 w-12" /></Table.Cell>
						<Table.Cell class="{CELL} {MIDDLE}"><Skeleton class="ml-auto h-3 w-4" /></Table.Cell>
						{#if live}<Table.Cell class="{CELL} {MIDDLE}"></Table.Cell>{/if}
						<Table.Cell class="{CELL} {MIDDLE}"></Table.Cell>
						<Table.Cell class="{CELL} pr-(--spacing-page)"><Skeleton class="h-3 w-16" /></Table.Cell>
					</Table.Row>
				{/each}
			</Table.Body>
		</Table.Root></div>
	{:else}
		<div class="overflow-hidden">
			<ul class="-mr-px grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--spacing-card)),1fr))]">
				{#each PLACES as place (place)}
					<li class="flex min-w-0 flex-col border-r border-b">
						<div class="border-b bg-canvas p-pane">
							<Skeleton class="aspect-video w-full rounded-none bg-muted-foreground/10 ring-1 ring-stage-line" />
						</div>
						<!-- 글 자리는 카드의 글(제목, 라이브의 판정, id, 덧붙인 값)과 같은 줄 높이와 간격으로 잡고, 막대는 줄 가운데에 둔다. 맨 아래 줄은 옆에 놓인 단추만큼 높다 -->
						<div class="flex min-w-0 flex-col gap-1 px-pane py-2">
							<div class="flex h-lh items-center"><Skeleton class="h-3 w-3/5" /></div>
							{#if live}
								<div class="flex h-lh items-center text-2xs"><Skeleton class="h-2.5 w-12" /></div>
							{/if}
							<div class="flex h-lh items-center text-2xs"><Skeleton class="h-2.5 w-2/5" /></div>
							<div class="flex h-6 items-center [@media(hover:none)]:h-11"><Skeleton class="h-2.5 w-3/5" /></div>
						</div>
					</li>
				{/each}
			</ul>
		</div>
	{/if}
</div>
