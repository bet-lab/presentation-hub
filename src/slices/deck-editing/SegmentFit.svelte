<script lang="ts">
	import * as Field from '$hub-ui/ui/field/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import { madeWith, ratioName } from './deck-ratio.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import { submit } from './inspector.client.ts';

	let { view, actions }: EditorPart = $props();
	const segment = $derived(view.segment);
	const made = $derived(segment?.canvas && segment.canvas.h !== view.deck.canvas.h ? segment.canvas : null);
	const linked = $derived(!!segment?.part && view.deck.segments.some(({ id, part }) => id !== segment.id && part === segment.part));
	let issue = $state('');
</script>

{#if segment && made}
	<div class="grid gap-1 border-b pb-4" data-segment-fit>
		<h3 class="font-semibold">화면 맞춤</h3>
		<p class="text-2xs text-muted-foreground">{madeWith(ratioName(made))} 구간입니다. {linked ? '이어진 구간이 함께 바뀝니다.' : ''}</p>
		<ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="화면 맞춤" disabled={!view.writable}
			bind:value={() => made.fit ?? 'keep', (next) => {
				if (next) issue = submit({ view, actions }, { kind: 'setFit', keep: next === 'keep' ? [segment.id] : [], redraw: next === 'redraw' ? [segment.id] : [] });
			}}>
			{#each [['keep', '모양 그대로'], ['redraw', '다시 그리기']] as [value, label] (value)}
				<ToggleGroup.Item {value} class="h-8 flex-1 aria-checked:bg-accent aria-checked:font-semibold [@media(hover:none)]:h-11">{label}</ToggleGroup.Item>
			{/each}
		</ToggleGroup.Root>
		{#if issue}<Field.Error>{issue}</Field.Error>{/if}
	</div>
{/if}
