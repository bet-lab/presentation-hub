<!--
	편집기의 내용 칸. 고른 구간의 장면 이름, 장면이 선언한 칸으로 만든 입력 칸, 들어오는 전환, 노트를 차례로 둔다.
	입력 칸의 이름과 값은 장면 선언과 덱 파일에서 읽은 것이다. 칸이 좁으면 전환의 두 칸을 위아래로 쌓는다.
	묶음(장면과 그 칸들, 전환, 노트)은 선 없이 간격으로 나눈다. 묶음 사이는 묶음 안의 칸 사이보다 넓다.
-->
<script lang="ts">
	import GripVerticalIcon from '@lucide/svelte/icons/grip-vertical';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { cn } from '$hub-ui/cn.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import * as InputGroup from '$hub-ui/ui/input-group/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { ScrollArea } from '$hub-ui/ui/scroll-area/index.ts';
	import * as Select from '$hub-ui/ui/select/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { TRANSITION_LABELS, transitionLabel, type SegmentView } from './editor-view.ts';
	import { FIELD, FOCUS } from './surface.ts';

	let { segment }: { segment: SegmentView } = $props();

	const uid = $props.id();
	const HEADING = 'text-xs font-medium text-muted-foreground';
	const kinds = Object.entries(TRANSITION_LABELS);
</script>

<div class="@container flex h-full min-h-0 flex-col">
	<div class="flex h-row shrink-0 items-center px-pane">
		<h2 class="text-lg font-semibold">내용</h2>
	</div>
	<ScrollArea class="min-h-0 flex-1">
		<div class="flex flex-col gap-6 px-pane pt-1 pb-pane">
			<div class="flex flex-col gap-field">
				<section class="grid gap-1">
					<h3 class={HEADING}>장면</h3>
					<p class="flex min-w-0 items-baseline gap-2">
						<span class="truncate text-base font-semibold">{segment.scene.name}</span>
						<code class="shrink-0 font-mono text-xs text-muted-foreground">{segment.scene.id}</code>
					</p>
				</section>

				{#each segment.fields as field (field.key)}
					{@const id = `${uid}-${field.key}`}
					{#if field.kind === 'text'}
						<div class="grid gap-1.5">
							<Label for={id}>{field.label}</Label>
							<Input {id} value={field.value} class={FIELD} />
						</div>
					{:else if field.kind === 'number'}
						<div class="grid gap-1.5">
							<Label for={id}>{field.label}</Label>
							<Input {id} type="number" value={field.value} class={cn(FIELD, 'tabular-nums')} />
						</div>
					{:else if field.kind === 'choice'}
						<div class="grid gap-1.5">
							<Label for={id}>{field.label}</Label>
							<Select.Root type="single" value={field.value}>
								<Select.Trigger {id} class={cn(FIELD, 'w-full')}>{field.value}</Select.Trigger>
								<Select.Content>
									{#each field.options as option (option)}
										<Select.Item value={option}>{option}</Select.Item>
									{/each}
								</Select.Content>
							</Select.Root>
						</div>
					{:else if field.kind === 'list'}
						<div class="grid gap-1.5" role="group" aria-labelledby={id}>
							<p {id} class="flex items-center gap-2 text-sm leading-none font-medium">
								{field.label}
								<span class="text-xs font-normal text-muted-foreground tabular-nums">{field.items.length}</span>
							</p>
							<ol class="grid gap-1.5">
								{#each field.items as item, order (order)}
									<li class="flex items-center gap-1">
										<button
											type="button"
											aria-label="{field.label} {order + 1} 옮기기"
											class={cn('cursor-grab rounded-sm text-muted-foreground hover:text-foreground', FOCUS)}
										>
											<GripVerticalIcon class="size-3.5" aria-hidden="true" />
										</button>
										<Input value={item} aria-label="{field.label} {order + 1}" class={FIELD} />
									</li>
								{/each}
							</ol>
							<Button variant="ghost" size="sm" class="justify-self-start text-muted-foreground">
								<PlusIcon data-icon="inline-start" />
								{field.label} 더하기
							</Button>
						</div>
					{:else}
						<div class="grid gap-1.5" role="group" aria-labelledby={id}>
							<p {id} class="text-sm leading-none font-medium">{field.label}</p>
							<!-- 칸이 좁으면 매체의 종류와 이름을 그림 아래 줄로 내린다 -->
							<div class={cn(FIELD, 'grid min-w-0 grid-cols-[auto_1fr] items-center gap-2.5 border p-1.5 @3xs:flex')}>
								<div class="aspect-video w-thumb shrink-0 overflow-hidden rounded-sm bg-muted">
									{#if field.sha !== null && field.type?.startsWith('image/')}
										<img src="/media/{field.sha}" alt="" class="size-full object-cover" />
									{:else if field.sha !== null && field.type?.startsWith('video/')}
										<video src="/media/{field.sha}" muted playsinline preload="auto" class="size-full object-cover"></video>
									{/if}
								</div>
								<div class="order-last col-span-2 min-w-0 px-0.5 @3xs:order-none @3xs:flex-1 @3xs:px-0">
									{#if field.sha === null}
										<p class="truncate text-xs text-muted-foreground">고른 매체가 없습니다</p>
									{:else}
										<p class="truncate text-xs">{field.type ?? ''}</p>
										<p class="truncate font-mono text-xs text-muted-foreground" title={field.sha}>{field.sha.slice(0, 12)}</p>
									{/if}
								</div>
								<Button variant="outline" size="sm" class="mr-1 justify-self-end">바꾸기</Button>
							</div>
						</div>
					{/if}
				{/each}
			</div>

			<section class="grid gap-2">
				<h3 class={HEADING}>전환</h3>
				{#if segment.enter === null}
					<p class="text-pretty text-muted-foreground">첫 구간에는 들어오는 전환이 없습니다.</p>
				{:else}
					<div class="grid gap-2 @3xs:grid-cols-2">
						<div class="grid gap-1.5">
							<Label for="{uid}-enter-kind">종류</Label>
							<Select.Root type="single" value={segment.enter.kind}>
								<Select.Trigger id="{uid}-enter-kind" class={cn(FIELD, 'w-full')}>{transitionLabel(segment.enter.kind)}</Select.Trigger>
								<Select.Content>
									{#each kinds as [kind, label] (kind)}
										<Select.Item value={kind}>{label}</Select.Item>
									{/each}
								</Select.Content>
							</Select.Root>
						</div>
						<div class="grid gap-1.5">
							<Label for="{uid}-enter-dur">길이</Label>
							<InputGroup.Root class={FIELD}>
								<InputGroup.Input
									id="{uid}-enter-dur"
									type="number"
									min="0"
									step="50"
									value={segment.enter.dur}
									disabled={segment.enter.kind === 'cut'}
									class="tabular-nums"
								/>
								<InputGroup.Addon align="inline-end">ms</InputGroup.Addon>
							</InputGroup.Root>
						</div>
					</div>
				{/if}
			</section>

			<div class="grid gap-1.5">
				<Label for="{uid}-notes">노트</Label>
				<Textarea id="{uid}-notes" value={segment.notes} class={FIELD} />
			</div>
		</div>
	</ScrollArea>
</div>
