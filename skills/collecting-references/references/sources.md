# Sites, effects and decks

## Public sites

`ref:site` needs Chrome to capture screens and FFmpeg to record the scroll. In a fresh browser environment it captures 1280 × 720 screens from the first screen to the end of the top-level document. The last capture covers only the remaining height. More than 40 screens is refused. Check the title, the fonts and colors, the screens and the scroll recording. Separate scroll areas inside the window and late-appearing content can be missing.

Navigation and subresources may reach public targets only. No signed-in window or cookie is brought along. Do not use internal addresses, credentials, WebSockets or material that needs a streaming playlist. The address, the title and the file name of a local original can remain in the item, so avoid addresses and file names that contain secrets.

For gzip, Brotli and zlib deflate responses the transferred size and the decompressed size are each checked. The limit is 32 MiB per resource and 192 MiB per page. Check the original response and retry if compression is truncated, encodings are stacked or unsupported, a compressed partial response arrives or a required stylesheet cannot be read.

## Effect clips

The input is a local video file, a public video file address (up to 512 MiB) or a public web page address. Video processing needs FFmpeg and ffprobe. Recording a web page also needs Chrome.

`--from` and `--to` are in seconds. The start is 0 or more. The end is greater than the start and no later than the video length. The actual cut follows the frame interval. For a web page the times are positions within its scroll recording. That recording plays at 24 frames per second and holds still for 0.5 seconds at both ends, so its times can differ from times you measured on the page itself. Check the cut clip, the playback copy and the representative picture.

## Reference decks

A deck has 1 to 256 pages. The original and the extracted JSON are limited to 64 MiB each, and the compressed page images to 160 MiB in total. Every page is scaled to 1280 pixels wide. The original PDF, the extracted JSON, the page images and the images with measurement lines drawn over them are kept as media on this device. This command is how a document is brought in. Never put one into a scene's image or video field.

Compare the page images with the measurement lines and check margins, titles, columns and charts. In the deck's color, type, layout and chart summaries, `source` tells PDF information (`pdf`), image analysis (`image`) and values a person set (`manual`) apart. `spread` is the difference between the largest and smallest value for numbers. For categories it is the share of pages that differ from the representative value.

A page that is only a picture gets estimated colors, margins and areas. Its text is not recognized. Never read a missing measurement as 0. Vector margins and areas are measured before the page height is rounded. A PNG is read in whole pixels down to its last row. A background that covers the whole page is left out of margins and ordinary fills. When several shapes cover the page, the background color is the one painted last, blended with the color beneath it if it is translucent. A shape with a hole does not count, nor does one whose size or clip leaves more than 1% of the page open. If the color worked out this way does not show on the rendered page, or only on cards that take up less than half of it, because a picture, a pattern, a gradient, a mask or a blend mode covers it, the most common color along the page's edge is recorded instead.

## Measure a deck again

`ref:deck --item` reads the original kept on this device. If the original fails verification or the page count does not match, the existing item stays. Text and measurements extracted automatically can change. A person's favorite, judgment, reasons, notes and page notes are preserved, as are values whose `source` is `manual`. Collecting a new file creates a separate item.
