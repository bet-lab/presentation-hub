<script lang="ts">
	import type { SceneInput } from './contract.ts';

	let { text, at, marks }: { text: string; at: string; marks?: SceneInput['marks'] } = $props();

	// 같은 글의 다음 후보는 한 글자 뒤부터다. 한 자리에 겹치는 굵기와 색은 함께 그린다.
	const runs = $derived.by(() => {
		if (!marks?.length) return [{ start: 0, value: text, style: 0 }];
		const styles = new Uint8Array(text.length);
		for (const mark of marks) {
			if (at !== mark.at) continue;
			let start = -1;
			for (let left = mark.nth ?? 1; left > 0; left--) {
				start = text.indexOf(mark.text, start + 1);
				if (start < 0) break;
			}
			if (start < 0) continue;
			for (let i = start; i < start + mark.text.length; i++) styles[i] |= (mark.bold ? 1 : 0) | (mark.accent ? 2 : 0);
		}
		const parts = [];
		for (let start = 0; start < text.length;) {
			let end = start + 1;
			while (styles[end] === styles[start]) end++;
			parts.push({ start, value: text.slice(start, end), style: styles[start] });
			start = end;
		}
		return parts;
	});
</script>

{#each runs as { start, value, style } (start)}{#if style}<span
	style:font-weight={style & 1 ? 'bolder' : undefined}
	style:color={style & 2 ? 'var(--color-accent)' : undefined}
>{value}</span>{:else}{value}{/if}{/each}
