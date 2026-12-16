<!--
	덱 목록의 뼈대. 목록을 받는 데 오래 걸릴 때만 띄운다. 지금 꼴(카드 격자나 표)의 자리를 그 꼴과 같은 칸과 줄로 잡아, 목록이 오면
	배치가 밀리지 않는다.
-->
<script lang="ts">
	import { Skeleton } from '$hub-ui/ui/skeleton/index.ts';
	import * as Table from '$hub-ui/ui/table/index.ts';
	import { ListForm } from './list-view.values.ts';

	let { form }: { form: ListForm } = $props();

	const PLACES = Array.from({ length: 8 }, (_, index) => index);
	const HEAD = 'h-(--spacing-row) border-r px-3 last:border-r-0';
	const CELL = 'border-r px-3 py-0 last:border-r-0';
</script>

<div aria-busy="true" data-testid="deck-skeleton" data-form={form.name}>
	{#if form === ListForm.TABLE}
		<Table.Root class="min-w-3xl table-fixed border-b">
			<Table.Header class="bg-muted">
				<Table.Row class="hover:bg-transparent">
					<Table.Head class="{HEAD} pl-(--spacing-page)"><Skeleton class="h-2.5 w-10" /></Table.Head>
					<Table.Head class="{HEAD} w-52"><Skeleton class="h-2.5 w-6" /></Table.Head>
					<Table.Head class="{HEAD} w-24"><Skeleton class="h-2.5 w-10" /></Table.Head>
					<Table.Head class="{HEAD} w-28"><Skeleton class="h-2.5 w-8" /></Table.Head>
					<Table.Head class="{HEAD} w-16"><Skeleton class="ml-auto h-2.5 w-6" /></Table.Head>
					<Table.Head class="{HEAD} w-16 pr-(--spacing-page)"><Skeleton class="ml-auto h-2.5 w-6" /></Table.Head>
				</Table.Row>
			</Table.Header>
			<Table.Body>
				{#each PLACES as place (place)}
					<Table.Row class="h-row hover:bg-transparent">
						<Table.Cell class="{CELL} pl-(--spacing-page)"><Skeleton class="h-3 w-3/5" /></Table.Cell>
						<Table.Cell class={CELL}><Skeleton class="h-3 w-24" /></Table.Cell>
						<Table.Cell class={CELL}><Skeleton class="h-3 w-14" /></Table.Cell>
						<Table.Cell class={CELL}><Skeleton class="h-3 w-12" /></Table.Cell>
						<Table.Cell class={CELL}><Skeleton class="ml-auto h-3 w-4" /></Table.Cell>
						<Table.Cell class="{CELL} pr-(--spacing-page)"></Table.Cell>
					</Table.Row>
				{/each}
			</Table.Body>
		</Table.Root>
	{:else}
		<div class="overflow-hidden">
			<ul class="-mr-px grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--spacing-card)),1fr))]">
				{#each PLACES as place (place)}
					<li class="flex min-w-0 flex-col border-r border-b">
						<div class="border-b bg-canvas p-pane">
							<Skeleton class="aspect-video w-full rounded-none" />
						</div>
						<div class="flex min-w-0 flex-col gap-2 px-pane py-2.5">
							<Skeleton class="h-3 w-3/5" />
							<Skeleton class="h-2.5 w-2/5" />
							<Skeleton class="h-2.5 w-4/5" />
						</div>
					</li>
				{/each}
			</ul>
		</div>
	{/if}
</div>
