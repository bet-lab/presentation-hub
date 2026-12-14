<!-- 규칙 1: style: 지시자와 style 속성 안의 식 -->
<script lang="ts">
	let { on = false }: { on?: boolean } = $props();
</script>

<p style:color="#fff">글</p>
<p style:font-size="13px">글</p>
<p style:background={'rgb(0 0 0)'}>글</p>
<p style={`color: #222`}>글</p>
<p style="color: {on ? '#333' : 'inherit'}">글</p>
<p style={`font: 600 15px/1.25 sans-serif`}>글</p>
