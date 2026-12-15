<script lang="ts">
	// 글을 코드로 돌리면 검사가 그 안을 볼 수 없다. 빌드가 forbidden-api 로 거절한다
	const shown = String(eval('1 + 1'));
</script>

<p>{shown}</p>
