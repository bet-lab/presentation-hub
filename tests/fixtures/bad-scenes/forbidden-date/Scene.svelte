<script lang="ts">
	// 인자 없는 new Date() 는 지금 시각이다. 빌드가 forbidden-api 로 거절한다
	const shown = new Date().getFullYear();
</script>

<p>{shown}</p>
