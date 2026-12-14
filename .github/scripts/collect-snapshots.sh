#!/usr/bin/env bash
# 시험이 바꾸거나 새로 만든 기준 이미지(Playwright 의 *-snapshots/ 아래 PNG)를 리포 안의 경로 그대로 $1 폴더에 모은다.
# 모은 수를 GITHUB_OUTPUT 의 count 로 낸다(없으면 0). snapshots.yml 이 쓴다.
set -eu
out=${1:?모을 폴더를 준다}
list=$(mktemp)
git ls-files --modified --others --exclude-standard -z -- ':(glob)**/*-snapshots/**' > "$list"
count=$(tr -cd '\0' < "$list" | wc -c | tr -d ' ')
if [ "$count" -gt 0 ]; then
	mkdir -p "$out"
	tar --null -T "$list" -cf - | tar -C "$out" -xf -
	echo "바뀌거나 새로 생긴 기준 이미지 $count 장:"
	tr '\0' '\n' < "$list"
else
	echo '바뀐 기준 이미지가 없다. 산출물을 올리지 않는다'
fi
echo "count=$count" >> "${GITHUB_OUTPUT:-/dev/null}"
rm -f "$list"
