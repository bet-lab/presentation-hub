<!--
	편집기의 내용 칸. 고른 구간의 장면 이름, 장면이 선언한 칸으로 만든 입력 칸, 들어오는 전환, 노트를 차례로 둔다.
	입력 칸의 이름과 값은 장면 선언과 덱 파일에서 읽은 것이다.
	라벨은 왼쪽 단(--spacing-label)에, 값은 오른쪽 단에 선다. 칸이 좁으면 라벨을 값 위로 올린다. 묶음 사이는 1px 선으로 가른다.
-->
<script lang="ts">
	import GripVerticalIcon from '@lucide/svelte/icons/grip-vertical';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import * as InputGroup from '$hub-ui/ui/input-group/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { ScrollArea } from '$hub-ui/ui/scroll-area/index.ts';
	import * as Select from '$hub-ui/ui/select/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { TRANSITION_LABELS, transitionLabel, type SegmentView } from './editor-view.ts';

	let { segment }: { segment: SegmentView } = $props();

	const uid = $props.id();
	const kinds = Object.entries(TRANSITION_LABELS);

	// 묶음의 이름은 표의 머리와 같은 작은 라벨이다
	const HEADING = 'text-3xs font-semibold tracking-wide text-muted-foreground';
	const GROUP = 'grid gap-field border-b p-pane';
	// 라벨과 값의 두 단. 라벨은 조작부 한 줄의 높이에 맞춰 첫 줄과 나란히 선다
	const ROW = 'grid min-w-0 gap-1 @3xs:grid-cols-[var(--spacing-label)_minmax(0,1fr)] @3xs:items-start @3xs:gap-2';
	const LABEL = 'text-2xs font-medium text-muted-foreground @3xs:h-control';
	// 입력 칸의 바탕은 본문과 같은 면이다. 칸은 테두리로 선다
	const FIELD = 'bg-background dark:bg-background';
</script>

<div class="@container flex h-full min-h-0 flex-col">
	<div class="flex h-row shrink-0 items-center border-b bg-muted px-pane">
		<h2 class="font-semibold">내용</h2>
	</div>
	<ScrollArea class="min-h-0 flex-1">
		<div class="flex flex-col">
			<section class={GROUP}>
				<h3 class={HEADING}>장면</h3>
				<p class="flex min-w-0 items-baseline gap-2">
					<span class="truncate text-sm font-semibold">{segment.scene.name}</span>
					<code class="shrink-0 font-mono text-2xs text-muted-foreground">{segment.scene.id}</code>
				</p>

				{#each segment.fields as field (field.key)}
					{@const id = `${uid}-${field.key}`}
					{#if field.kind === 'text'}
						<div class={ROW}>
							<Label for={id} class={LABEL}>{field.label}</Label>
							<Input {id} value={field.value} class={FIELD} />
						</div>
					{:else if field.kind === 'number'}
						<div class={ROW}>
							<Label for={id} class={LABEL}>{field.label}</Label>
							<Input {id} type="number" value={field.value} class="{FIELD} tabular-nums" />
						</div>
					{:else if field.kind === 'choice'}
						<div class={ROW}>
							<Label for={id} class={LABEL}>{field.label}</Label>
							<Select.Root type="single" value={field.value}>
								<Select.Trigger {id} class="{FIELD} w-full">{field.value}</Select.Trigger>
								<Select.Content>
									{#each field.options as option (option)}
										<Select.Item value={option}>{option}</Select.Item>
									{/each}
								</Select.Content>
							</Select.Root>
						</div>
					{:else if field.kind === 'list'}
						<!--
							목록의 줄마다 손잡이는 라벨 단의 오른쪽 끝에, 입력 칸은 값 단에 선다. 그래서 목록의 입력 칸도 다른 칸과
							같은 세로줄에서 시작한다. 라벨은 첫 줄의 왼쪽에 얹고, 손잡이의 자리는 비워 둔다.
							얹은 라벨의 상자가 첫 손잡이를 덮으므로 라벨은 포인터 입력을 받지 않는다
						-->
						<div class="relative grid min-w-0 gap-1" role="group" aria-labelledby={id}>
							<p
								{id}
								class="{LABEL} flex items-center gap-1.5 @3xs:pointer-events-none @3xs:absolute @3xs:top-0 @3xs:left-0 @3xs:w-label @3xs:pr-5"
							>
								<span class="truncate">{field.label}</span>
								<span class="text-3xs font-normal tabular-nums">{field.items.length}</span>
							</p>
							<ol class="grid gap-1">
								{#each field.items as item, order (order)}
									<li class="flex min-w-0 items-center gap-1 @3xs:grid @3xs:grid-cols-[var(--spacing-label)_minmax(0,1fr)] @3xs:gap-2">
										<button
											type="button"
											aria-label="{field.label} {order + 1} 옮기기"
											class="cursor-grab rounded-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring @3xs:justify-self-end"
										>
											<GripVerticalIcon class="size-3.5" aria-hidden="true" />
										</button>
										<Input value={item} aria-label="{field.label} {order + 1}" class={FIELD} />
									</li>
								{/each}
							</ol>
							<!-- 더하기 단추는 입력 칸의 왼쪽 끝에 맞춘다 -->
							<div class="flex pl-4.5 @3xs:grid @3xs:grid-cols-[var(--spacing-label)_minmax(0,1fr)] @3xs:gap-2 @3xs:pl-0">
								<Button variant="ghost" size="sm" class="justify-self-start text-muted-foreground @3xs:col-start-2">
									<PlusIcon data-icon="inline-start" />
									{field.label} 더하기
								</Button>
							</div>
						</div>
					{:else}
						<div class={ROW} role="group" aria-labelledby={id}>
							<p {id} class="{LABEL} flex items-center">{field.label}</p>
							<div class="flex min-w-0 items-center gap-2">
								<div class="aspect-video w-16 shrink-0 overflow-hidden bg-muted ring-1 ring-stage-line">
									{#if field.sha !== null && field.type?.startsWith('image/')}
										<img src="/media/{field.sha}" alt="" class="size-full object-cover" />
									{:else if field.sha !== null && field.type?.startsWith('video/')}
										<video src="/media/{field.sha}" muted playsinline preload="auto" class="size-full object-cover"></video>
									{/if}
								</div>
								<div class="min-w-0 flex-1">
									{#if field.sha === null}
										<p class="truncate text-2xs text-muted-foreground">고른 매체가 없습니다</p>
									{:else}
										<p class="truncate text-2xs">{field.type ?? ''}</p>
										<p class="truncate font-mono text-2xs text-muted-foreground" title={field.sha}>{field.sha.slice(0, 12)}</p>
									{/if}
								</div>
								<Button variant="outline" size="sm" class="shrink-0">바꾸기</Button>
							</div>
						</div>
					{/if}
				{/each}
			</section>

			<section class={GROUP}>
				<h3 class={HEADING}>전환</h3>
				{#if segment.enter === null}
					<p class="text-pretty text-muted-foreground">첫 구간에는 들어오는 전환이 없습니다.</p>
				{:else}
					<div class={ROW}>
						<Label for="{uid}-enter-kind" class={LABEL}>종류</Label>
						<Select.Root type="single" value={segment.enter.kind}>
							<Select.Trigger id="{uid}-enter-kind" class="{FIELD} w-full">{transitionLabel(segment.enter.kind)}</Select.Trigger>
							<Select.Content>
								{#each kinds as [kind, label] (kind)}
									<Select.Item value={kind}>{label}</Select.Item>
								{/each}
							</Select.Content>
						</Select.Root>
					</div>
					<div class={ROW}>
						<Label for="{uid}-enter-dur" class={LABEL}>길이</Label>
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
							<InputGroup.Addon align="inline-end" class="text-2xs">ms</InputGroup.Addon>
						</InputGroup.Root>
					</div>
				{/if}
			</section>

			<div class="{ROW} p-pane">
				<Label for="{uid}-notes" class={LABEL}>노트</Label>
				<Textarea id="{uid}-notes" value={segment.notes} class={FIELD} />
			</div>
		</div>
	</ScrollArea>
</div>
