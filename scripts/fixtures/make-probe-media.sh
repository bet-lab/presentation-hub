#!/bin/sh
# 시험 매체 둘(영상 하나, 그림 하나)을 만들어 <매체 폴더>/objects/<해시 앞 두 자>/<sha256> 에 두고,
# 메타 파일을 <매체 폴더>/meta/<해시 앞 두 자>/<sha256>.json 에 쓴다.
#
#   sh scripts/fixtures/make-probe-media.sh tests/fixtures/content/media
#
# 영상: 320×180, 24fps, 4초, H.264 main, yuv420p, -g 6, +faststart, 소리 없음.
#       1초마다 화면 전체가 다른 단색이다. 0–1초 0xff0000, 1–2초 0x00ff00, 2–3초 0x0000ff, 3–4초 0xffffff.
# 그림: 64×64 PNG. 32×32 칸 넷이다. 왼쪽 위 0xff00ff, 오른쪽 위 0x00ffff, 왼쪽 아래 0xffff00, 오른쪽 아래 0xff8000.
# 만든 파일은 커밋한다. CI 는 ffmpeg 없이 그 파일을 쓴다.
set -eu

if [ "$#" -ne 1 ]; then
	echo "쓰는 법: sh $0 <매체 폴더>" >&2
	exit 2
fi
media=$1
command -v ffmpeg >/dev/null 2>&1 || { echo "ffmpeg 가 없다" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "${work:?}"' EXIT INT TERM

# 같은 ffmpeg·x264 판이면 기계와 상관없이 같은 바이트가 나오게 한다(메타데이터를 빼고 x264 는 한 줄로 돈다).
exact='-fflags +bitexact -flags:v +bitexact -map_metadata -1'

# shellcheck disable=SC2086
ffmpeg -hide_banner -loglevel error -nostdin -y \
	-f lavfi -i color=c=0xff0000:s=320x180:r=24:d=1 \
	-f lavfi -i color=c=0x00ff00:s=320x180:r=24:d=1 \
	-f lavfi -i color=c=0x0000ff:s=320x180:r=24:d=1 \
	-f lavfi -i color=c=0xffffff:s=320x180:r=24:d=1 \
	-filter_complex '[0][1][2][3]concat=n=4:v=1:a=0,scale=out_color_matrix=bt601:out_range=tv,format=yuv420p' \
	-c:v libx264 -threads 1 -profile:v main -pix_fmt yuv420p -g 6 -r 24 \
	-colorspace smpte170m -color_primaries smpte170m -color_trc smpte170m -color_range tv \
	-movflags +faststart -an $exact \
	"$work/probe-video.mp4"

# shellcheck disable=SC2086
ffmpeg -hide_banner -loglevel error -nostdin -y \
	-f lavfi -i 'color=c=0xff00ff:s=32x32,format=rgb24' \
	-f lavfi -i 'color=c=0x00ffff:s=32x32,format=rgb24' \
	-f lavfi -i 'color=c=0xffff00:s=32x32,format=rgb24' \
	-f lavfi -i 'color=c=0xff8000:s=32x32,format=rgb24' \
	-filter_complex '[0][1][2][3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0' \
	-frames:v 1 -c:v png $exact \
	"$work/probe-texture.png"

sha256_of() {
	if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1
}

# 파일 하나를 해시 이름으로 두고 메타 파일을 쓴다. 같은 이름의 파일이 있으면 내용이 같을 때만 그대로 둔다.
place() {
	file=$1 type=$2 source=$3
	sha=$(sha256_of "$file")
	size=$(wc -c <"$file" | tr -d ' ')
	head=$(printf '%s' "$sha" | cut -c 1-2)
	dest="$media/objects/$head/$sha"
	mkdir -p "$media/objects/$head" "$media/meta/$head"
	if [ -e "$dest" ]; then
		cmp -s "$file" "$dest" || { echo "다른 내용의 파일이 이미 있다: $dest" >&2; exit 1; }
	else
		cp "$file" "$dest"
	fi
	printf '{\n\t"sha256": "%s",\n\t"size": %s,\n\t"type": "%s",\n\t"source": "%s"\n}\n' \
		"$sha" "$size" "$type" "$source" >"$media/meta/$head/$sha.json"
	printf 'media:%s %s\n' "$sha" "$type"
}

place "$work/probe-video.mp4" video/mp4 '직접 만든 것. scripts/fixtures/make-probe-media.sh 가 ffmpeg 로 만든 단색 영상'
place "$work/probe-texture.png" image/png '직접 만든 것. scripts/fixtures/make-probe-media.sh 가 ffmpeg 로 만든 단색 칸 그림'
