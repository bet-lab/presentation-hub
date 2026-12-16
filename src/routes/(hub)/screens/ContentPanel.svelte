<!--
	편집기의 내용 칸. 고른 구간의 장면 이름, 장면이 선언한 칸으로 만든 입력 칸, 들어오는 전환, 노트를 차례로 둔다.
	입력 칸의 이름과 값은 장면 선언과 덱 파일에서 읽은 것이다.
	라벨과 값을 두 열로 맞춘 폼이다. 라벨 열의 폭은 theme.css 의 --spacing-label 이고, 칸이 좁으면 라벨을 값 위로 올린다.
	묶음(장면, 전환)은 옅은 띠의 머리로 가른다.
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
	import { Separator } from '$hub-ui/ui/separator/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { TRANSITION_LABELS, transitionLabel, type SegmentView } from './editor-view.ts';

	let { segment }: { segment: SegmentView } = $props();

	const uid = $props.id();
	const kinds = Object.entries(TRANSITION_LABELS);

	// 묶음의 머리
	const HEADING = 'flex h-6 items-center border-y bg-muted px-pane text-2xs font-semibold text-muted-foreground';
	// 라벨과 값의 한 줄
	const ROW = 'grid min-w-0 items-start gap-x-2 gap-y-1 @3xs:grid-cols-[var(--spacing-label)_minmax(0,1fr)]';
	// 라벨은 조작부의 높이에 맞춰 선다
	const LABEL = 'flex min-h-control items-center gap-1.5 text-xs leading-none font-normal text-muted-foreground';
	// 값은 본문 크기다
	const FIELD = 'h-control text-sm md:text-sm';
</script>

<div class="@container flex h-full min-h-0 flex-col">
	<div class="flex h-head shrink-0 items-center border-b px-pane">
		<h2 class="text-xs font-semibold">내용</h2>
	</div>
	<ScrollArea class="min-h-0 flex-1">
		<div class="flex flex-col">
			<section>
				<h3 class="{HEADING} border-t-0">장면</h3>
				<div class="flex flex-col gap-field p-pane">
					<p class="flex min-w-0 items-baseline gap-2">
						<span class="truncate text-base font-semibold">{segment.scene.name}</span>
						<code class="shrink-0 font-mono text-xs text-muted-foreground">{segment.scene.id}</code>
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
								<Input {id} type="number" value={field.value} class="{FIELD} font-mono tabular-nums" />
							</div>
						{:else if field.kind === 'choice'}
							<div class={ROW}>
								<Label for={id} class={LABEL}>{field.label}</Label>
								<Select.Root type="single" value={field.value}>
									<Select.Trigger {id} size="sm" class="w-full text-sm">{field.value}</Select.Trigger>
									<Select.Content>
										{#each field.options as option (option)}
											<Select.Item value={option} class="text-sm">{option}</Select.Item>
										{/each}
									</Select.Content>
								</Select.Root>
							</div>
						{:else if field.kind === 'list'}
							<div class={ROW} role="group" aria-labelledby={id}>
								<p {id} class={LABEL}>
									{field.label}
									<span class="font-mono text-2xs tabular-nums">{field.items.length}</span>
								</p>
								<div class="grid min-w-0 gap-1">
									<!-- 줄들은 테두리를 겹쳐 한 묶음으로 선다. 초점을 쥔 줄이 위로 올라온다 -->
									<ol class="flex flex-col">
										{#each field.items as item, order (order)}
											<li class="relative -mt-px flex first:mt-0 focus-within:z-10">
												<button
													type="button"
													aria-label="{field.label} {order + 1} 옮기기"
													class="flex h-control w-5 shrink-0 cursor-grab items-center justify-center border border-r-0 border-input bg-muted text-muted-foreground hover:text-foreground"
												>
													<GripVerticalIcon class="size-3.5" aria-hidden="true" />
												</button>
												<Input value={item} aria-label="{field.label} {order + 1}" class={FIELD} />
											</li>
										{/each}
									</ol>
									<Button variant="ghost" size="xs" class="justify-self-start">
										<PlusIcon data-icon="inline-start" />
										{field.label} 더하기
									</Button>
								</div>
							</div>
						{:else}
							<div class={ROW} role="group" aria-labelledby={id}>
								<p {id} class={LABEL}>{field.label}</p>
								<div class="flex min-w-0 flex-wrap items-center gap-2 border border-input p-1">
									<div class="aspect-video w-16 shrink-0 overflow-hidden bg-muted">
										{#if field.sha !== null && field.type?.startsWith('image/')}
											<img src="/media/{field.sha}" alt="" class="size-full object-cover" />
										{:else if field.sha !== null && field.type?.startsWith('video/')}
											<video src="/media/{field.sha}" muted playsinline preload="auto" class="size-full object-cover"></video>
										{/if}
									</div>
									<div class="min-w-0 flex-1">
										{#if field.sha === null}
											<p class="truncate text-xs text-muted-foreground">고른 매체가 없습니다</p>
										{:else}
											<p class="truncate text-xs">{field.type ?? ''}</p>
											<p class="truncate font-mono text-2xs text-muted-foreground" title={field.sha}>{field.sha.slice(0, 12)}</p>
										{/if}
									</div>
									<Button variant="outline" size="xs" class="mr-1 ml-auto shrink-0 border-input">바꾸기</Button>
								</div>
							</div>
						{/if}
					{/each}
				</div>
			</section>

			<section>
				<h3 class={HEADING}>전환</h3>
				<div class="flex flex-col gap-field p-pane">
					{#if segment.enter === null}
						<p class="text-pretty text-muted-foreground">첫 구간에는 들어오는 전환이 없습니다.</p>
					{:else}
						<div class={ROW}>
							<Label for="{uid}-enter-kind" class={LABEL}>종류</Label>
							<Select.Root type="single" value={segment.enter.kind}>
								<Select.Trigger id="{uid}-enter-kind" size="sm" class="w-full text-sm">{transitionLabel(segment.enter.kind)}</Select.Trigger>
								<Select.Content>
									{#each kinds as [kind, label] (kind)}
										<Select.Item value={kind} class="text-sm">{label}</Select.Item>
									{/each}
								</Select.Content>
							</Select.Root>
						</div>
						<div class={ROW}>
							<Label for="{uid}-enter-dur" class={LABEL}>길이</Label>
							<InputGroup.Root class="h-control">
								<InputGroup.Input
									id="{uid}-enter-dur"
									type="number"
									min="0"
									step="50"
									value={segment.enter.dur}
									disabled={segment.enter.kind === 'cut'}
									class="h-full font-mono text-xs tabular-nums md:text-xs"
								/>
								<InputGroup.Addon align="inline-end" class="font-mono">ms</InputGroup.Addon>
							</InputGroup.Root>
						</div>
					{/if}
				</div>
			</section>

			<Separator />

			<div class="p-pane">
				<div class={ROW}>
					<Label for="{uid}-notes" class={LABEL}>노트</Label>
					<Textarea id="{uid}-notes" value={segment.notes} class="text-sm md:text-sm" />
				</div>
			</div>
		</div>
	</ScrollArea>
</div>
