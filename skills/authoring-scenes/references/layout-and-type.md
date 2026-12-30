# Lay out a slide and size its text

Defaults that keep one deck looking like one deck. Pixel values are canvas pixels at 1280 × 720. The person's own choice for a slide always comes first, and nothing here is a reason to restyle a slide they already accepted.

## Decide first: is it read or looked at?

- **Things to read** use the full width between the margins: charts, tables, code, running text. The wider they are, the easier they read.
- **Things to look at** keep a comfortable size and stand in the middle: objects, symbols, diagrams, pictures that show a count. Leave the rest of the slide empty. Enlarging them to fill the slide makes them heavy and the space around them uneasy.

If a slide looks empty, fix the arrangement first (center, spacing, symmetry). This choice wins when a rule below disagrees with it.

## Place things

1. **One starting line.** What people read starts at the left edge of the title. In a chart, the outermost label of the vertical axis stands on that line, not the axis itself. When the only vertical axis is on the right, the plot starts on that line and the outermost label of the axis ends at the right margin. Symmetric figures stand on the vertical center line of the slide instead. Pick one of the two. A shift of 10 to 80 px from the title's edge looks like a mistake.
2. **One ending line.** What people read runs to the right margin, where the page number ends. Only short lines of text and columns of numbers stop earlier.
3. **The middle of the body vertically.** See [Center the figure in the body](styles.md#center-the-figure-in-the-body).
4. **Fixed ways to split the width.** A side column is 216, 304 or 400 px, the narrowest that holds its longest line, 64 px away from the figure and centered on it vertically. Equal columns are two, three or four, 48 px apart.
5. **Near means related.** Keep about 32 px between a number and its explanation and at least 56 px between two such groups. Inner spacing never exceeds outer spacing.
6. **Nothing half in the margin.** A figure either ends inside the margins or runs off the edge of the screen. Text always stays inside.
7. **Empty space stays empty.** Do not add decoration to fill it.
8. **Neighbors line up.** Give objects in a row the same visible height and even gaps. Center each name and its explanation under its own picture. The title of a chart stays at the left end of its axis. In a tilted picture, see [Label a tilted picture](#label-a-tilted-picture).
9. **Align what the eye sees, not the boxes.** Two texts with the same `left` may not share an edge when their sizes or first letters differ. A large letter usually has more empty space inside its box, so a small line under an 84 px title can stick out to the left by several pixels. A triangle centered in a circle by its box looks off center. Render the slide, place candidates 1 px apart next to each other, and keep the one that looks aligned. Move the smaller text and leave the title where it is on the other slides. Measuring where the paint starts narrows the range, but the look decides. The tip of a slanted `W` or the curve of an `O` has to reach slightly past a straight stem. Write the reason next to the corrected value in the code. Leave alone what already looks aligned. Correct a visible misalignment even when it was there before your change. On a slide the person already accepted, show them the corrected version first.

| Slide | Arrangement |
| --- | --- |
| Chart with a key number | The chart runs from the left margin to the side column. The number is centered on the plot area. |
| One wide chart | The outermost label of a vertical axis stands at the margin on its own side. On a side without a vertical axis, the plot runs to the margin or to the legend beside it. |
| Charts side by side | Equal columns. Each chart fills its column. |
| Two or three objects or symbols | Their own size, symmetric around the center line, text centered under each. |
| Labeled bars or a table | Names start at the left margin. All bars start on one line after the longest name. |
| Diagram in the middle | The figure itself is centered even when the labels on its two sides differ in length. |
| Flow or process | From the left margin to the right margin, step names on one line. |
| Figure with running text | The text starts at the left margin and is 360 to 400 px wide. The figure takes the rest. |
| Picture that breaks the frame | It runs to the edges of the screen. Text keeps the margins. No centering. |
| One large statement or number | It starts where the title would. The rest stays empty. |
| Steps that appear one by one | Arrange the finished picture. If the first screen is more than half empty, show what comes later faintly from the start. |
| Slides that continue each other | The same thing stays in the same place. |

## Rank the text of a plot

A plot is a picture whose marks stand where numbers put them, on an axis or a scale: lines, bars, scatters, heat maps. In a plot the marks carry the message and the words help people read them. In a diagram, a tilted picture or a map, a name often is the message, so this section does not apply there. If you cannot tell which one you have, ask what is left without the words. A plot still shows its trend. A diagram becomes unnamed shapes.

Every helping text has one role, and the roles have an order of strength: axis name, then tick, then legend.

| Role | `data-plot-text` | Tokens | Default theme |
| --- | --- | --- | --- |
| Axis name with its unit, name of a target line, category under a bar | `axis-name` | `--chart-label-*` | 22 px, 400, secondary |
| Tick, including the points of time under a line | `tick` | `--chart-tick-*` | 20 px, 400, muted |
| Legend | `legend` | `--chart-legend-*` | 18 px, 400, muted |
| Name at the end of a line or beside a point | `name` | `--chart-name-*` | same as the legend |
| Value at a bar, a point or beside the legend | `value` | `--chart-value-*` | 22 px, 400, secondary |
| The value the plot is about | `value-strong` | `--chart-value-strong-*` | 22 px, 600, primary |

Each role ends in `-font-size`, `-font-weight` and `-color`. A theme may leave these names out except `--chart-label-font-size`, `--chart-label-color`, `--chart-tick-font-size` and `--chart-tick-color`, and the hub then fills in the rest. The legend it fills in is 2 px smaller than the tick, never below 16 px and never above the tick. When a theme writes its axis name as `calc(var(--chart-tick-font-size) + 2px)`, changing the tick alone moves all three.

1. **Step the sizes down in the same order.** On a plot that fills the slide, make the ticks at least 18 px, the axis names about 2 px larger and the legend about 2 px smaller. These are not fixed numbers. A small plot beside text may go lower and a single large one higher, but the order stays. To do that, multiply all three by the same factor, as in `calc(var(--chart-tick-font-size) * 0.8)`, and put `data-free-size` on the plot. Keep every text at 14 px or more. The theme's own values may be smaller than this. Then ask the owner of the theme to raise them rather than writing pixels into each scene.
2. **Never set a helping text in bold.** Only `value-strong` may be bold. Use it for one value, or for the values of the one series the plot is about. To point out the name of a series, fade the other series instead.
3. **Never let the legend outweigh the axis name.** It may not be larger, heavier or darker. Keep it at regular weight and in the muted color. Do not go thinner or paler than that, because it must still be readable from the back row.
4. **Keep names out of the plot area.** Put the legend outside the plot, and choose the side from the layout of the slide. Neither side is the rule. A legend laid out in a row above the plot keeps the full width, which helps a long time axis or many categories. A legend to the right keeps the height, and fits when the names are short and few. Charts side by side use the same side. When there is room past the end of a line, its name may stand there instead. When the names stand to the right of lines and their order has no meaning of its own, list them in the order in which the lines end, from top to bottom. One series needs no legend.
5. **Say each thing once.** Do not repeat in the plot what the title or subtitle already says, such as the name of the only series or of the measured quantity.
6. **Mark each text with its role.** Put `data-plot-text="legend"` and so on on the text or an element around it. The deck check then compares the strengths on every stop. It never guesses, so a text without the mark is not checked. Leave the mark off names in diagrams, tilted pictures and maps.

The built-in `chart` scene follows these roles and sizes by itself. Its `legendPlace` field picks the side of the legend for each slide, `top` or `right`.

## Label axes and draw markers

1. **Write the unit once, in the name.** The axis is named `Distance (km)` and its ticks read `0`, `10`, `20`. The same holds for the row and column headers of a table or heat map that share one unit. Repeating the unit at every tick adds no information and takes space from the figure. A value that stands on its own, such as a key number or the one point you call out, keeps its unit. Values written on every bar or point do not.
2. **Run each name along its own axis.** The name of the horizontal axis lies under its ticks. By default the name of the vertical axis is turned 90° counterclockwise and centered beside its ticks, on the right when the scale is on the right. When both names lie horizontally, the audience has to guess which axis each one belongs to. Write it horizontally above the axis when the person asks for that or when the layout calls for it, that is when the turned name is longer than the axis or takes width that a narrow plot needs. Charts side by side use the same direction. In a three-dimensional chart, put each name beside the middle of its axis.
3. **Keep the inside of a hollow marker clean.** Draw a marker that is white or only outlined after every line that crosses its inside: data lines of every series, guides, connectors, axes and gridlines. With several series, draw all the lines first and then all the markers. A white marker keeps its white fill. Fill an outlined one with the color directly behind it, for example `fill: var(--color-slide-bg)`. With `fill: none` the line shows through even when the marker is on top. When the marker has to stay transparent, clip every line out of its inside. A line that only stops at the edge can still reach in with its width or a round cap.
4. **Outline the points of a scatter.** Give every filled point a thin outline in the color of the plot area, so that points which overlap can still be told apart. On a map or picture, use one color that stands out from both the points and what lies behind them. Do this by default, since a small change in the data can bring points together. About a fifth of the radius is enough. Paint the outline under the fill so that the point keeps its size. At a radius of 5 px, `stroke: var(--color-slide-bg); stroke-width: 2.4px; paint-order: stroke` shows about 1 px, because the fill covers the inner half. On a canvas, stroke and then fill each point before the next one. Keep a point opaque once it has arrived. With opacity on single points the outlines fade and the overlap becomes a dark blot. Set the opacity on the group of a series only while it fades in or out, because a faded outline lets the lines and points behind it through. For a series that stays pale, keep the fill and the outline opaque and mix the fill with the background, for example `color-mix(in srgb, var(--chart-series-2) 80%, var(--color-slide-bg))`. Leave the outline out when points are smaller than about 3 px in radius or so many that they cover each other almost completely. There the outlines hide the data, so show the density instead, for example with binned colors.

The built-in `chart` scene places both names itself. Its `yNamePlace` field picks the direction of the vertical one. `auto` turns it upright and lays it above the axis only when it is longer than the plot is tall. Put the unit of its horizontal axis in `xName`, not in `categories`. Cells of the built-in `table` keep their units.

## Label a tilted picture

In an isometric or otherwise tilted picture, decide what each text is before you place it. The angle of the text tells the audience that it belongs to the object.

1. **Only the name of an object lies in the picture.** A name is a noun for the thing it touches, such as `Encoder`, `Embeddings` or `Building 4`. Lay it on the plane of the object's front face, parallel to the bottom edge, and center it below that face. Names of things in one row all go on the same side. Put a name beside its object, at the same angle, only when there is no room below.
2. **Steps and explanations stay flat.** `Pretrain`, `Choose` or a sentence says what happens, not what the object is. Laid under an object, it reads as that object's name. Put it in the subtitle or in a flat row of text. Notes on how to read the picture, such as `One window is one hour.`, go into a flat key.
3. **Name what goes in, what it passes through and what comes out.** Use the words of the field, and the same word for the same thing on every slide.
4. **Leave room for the names.** When objects stand so close that a name touches its neighbor, make the objects smaller instead of moving the name.
5. **Measure an angle that looks wrong.** Compare the text with the bottom edge of the object in degrees. If they are equal, move the text closer to the edge, since distance alone makes parallel lines look different.

When someone points out one wrong label, the cause is usually on other slides too. Go through every stop of the deck and list each text in a table with the object it names, whether it is a name or an explanation, and where it stands. Fix all rows that break these rules, then show the result.

## Size text

Text has three layers. Decide the layer first and the size follows.

| Layer | What the audience does | Size |
| --- | --- | --- |
| Shown | Sees it at a glance from the back row | 32 px and up |
| Read | Reads it while the presenter talks | 22 to 26 px |
| Checked | Looks it up only when interested | 14 to 20 px |

A sentence people must read to follow the talk belongs to the second layer. The third is for units, axis names and short notes the story does not need.

Write the theme's step, not a pixel value. The deck then keeps its hierarchy when the theme changes.

| Role | Step | Weight and color |
| --- | --- | --- |
| Statement, short name on a cover, section opener | `--font-size-3xl` | title weight, primary |
| Closing sentence, several numbers, number beside a chart | `--font-size-2xl` | title weight, primary or accent |
| Title of a slide with content below it, formula | `--font-size-xl` | title weight, primary |
| The value a picture is about | `--font-size-lg` | title weight, the color of that object |
| Item name on a text slide, explanation of a very large number | `--font-size-md` | 600 for the name, 400 for the explanation |
| Subtitle, body text, name in a picture, explanation of a key number | `--font-size-base` | 600 for the name, 400 for text in the secondary color |
| Name of a person on a cover or an ending | `--font-size-md` | 600 primary |
| Affiliation, place and date under that name | `--font-size-base` | 400 secondary |
| Short note, unit, cell of a dense table | `--font-size-sm` | 400 secondary |
| Text of a plot | the `--chart-*` tokens, near `--font-size-sm` | see [Rank the text of a plot](#rank-the-text-of-a-plot) |
| Source, page number | `--font-size-xs` | 400 muted |

In a theme with small differences between steps, move statements and key numbers up by one or two steps so that the layers stay apart. Where `3xl` is 64 px or more, a section opener may take `2xl` instead. Use one of the two through the whole deck. Use the theme's title weight where the table says 600 if the theme has no such weight. The role tokens of the contract, such as `--font-title-large` and `--font-subtitle`, follow the theme author's choice instead of this table. Both are sizes of the theme, so the check accepts either.

**Text larger than 64 px is free.** A number or a short phrase that leads a whole slide takes the size the composition needs, on a step or not. If you need a starting point, try 84, 104, 128, 160, 200 or 240. Do not align it with large text on other slides. Only large numbers that are compared on the same slide share one size.

1. Use at most five sizes on one screen, not counting the smallest step and the text of a plot. Three or four are usually enough.
2. Up to 64 px, the same role has the same size through the whole deck. Spare room is no reason to enlarge it and lack of room is no reason to shrink it.
3. Up to 64 px, do not invent sizes between the steps. Text inside a scaled SVG or a zoomed picture should also land on a step once the picture rests.
4. Neighboring layers differ by more than 1.5 times, or in both weight and color. Two bold texts of nearly the same size look like a mistake. The text of a plot is the exception and steps down by about 2 px.
5. The larger the number, the larger its explanation: `md` beside about 200 px, `base` beside about 84 px, `sm` beside about 52 px.
6. The accent color means one thing on a slide. Colors that carry data do not count.
7. When text does not fit, shorten it, then break the line, then split the slide. Do not lower the size.
8. Break lines where the meaning breaks. Keep an explanation within about 50 Latin or 30 Korean characters per line and three lines, and leave no single word on the last line.
9. Keep at least 72 px between texts that stand side by side. If there is less, add a line break.
10. A cover title of four lines or more uses `--font-size-xl`.
11. A person's name is one step larger than the affiliation under it, wherever the two stand together. Weight alone does not set them apart. If a long affiliation does not fit, shorten it or break the line and keep both sizes.
12. In a table, column names and row names are at least as large as the cells and one or two weights heavier, for example 600 over 400 cells. Never set them smaller or lighter than what they name. When a table is tight, shorten the cells or drop a column and keep the names. A repeated row name may turn muted.

| What the slide says | Sizes |
| --- | --- |
| Remember this number | one free size around 200 px + `md` |
| Take this sentence home | `3xl` alone, without a subtitle |
| It got better or worse | title + a number of 84 px or more + `base` |
| Compare several numbers | title + `2xl` for each number + `base` names + `sm` notes |
| The chart proves it | title + `2xl` beside the chart + `sm` for the text of the plot |
| Read the chart itself | title + `sm` for the text of the plot |
| How a thing works | title + `base` part names. A value the story is about takes `lg` |
| Explained in words | title + `md` item names + `base` text |
| A table | title + `base` cells at 400 + `base` column and row names at 600. Use `sm` for both when there are many rows |
| A formula, explained | title + `xl` symbols + `sm` meanings + `2xl` result |

## Leave these alone

- Exponents, subscripts and single math symbols. Their size is tuned to look equal to the text beside them.
- Names on small pictures in a dense row, when the step above would touch the picture. Stay at the smallest step or above.
- Text drawn on a tilted or three-dimensional surface.
- Versions a deck keeps but does not show, and candidates nobody picked. They are records.

`hub deck check` warns about text that is too small, sizes the theme does not have, too many sizes on one screen, and text of a plot that is bold or outranks the axis name. See [Read type warnings](verification.md#read-type-warnings).
