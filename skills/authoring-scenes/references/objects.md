# Let people point at what they see

Use `가리켜 적기` or `R` in the hub to check what a scene reports when someone clicks its picture. The request can include the object's name, values, source path and drawing line. In a theme preview those details describe the sample picture. The theme is the scope of the request.

## What arrives without any work

The hub calls an unnamed thing by its kind in Korean, such as `글` (text), `그림` (picture), `상자` (box), `사각형` (rectangle), `원` (circle) or `선` (line). It adds the file and line that drew it, and the lines that called that line. When one line drew several things, it also says which of them was picked, such as 3 of 12. A text that appears once in the segment's props comes with its place in the deck file.

This works for HTML, SVG and 2D canvas without changes to the scene. Leave titles, labels, axes, backgrounds and one-off shapes as they are.

## When to add a name

Add a name when the line alone cannot tell which thing was picked and people call it by a number or a value. Examples are building 6 of a site plan, the bar for March or one of forty sensors. For a canvas, start from the bundled `examples/scenes/named-bars/` folder. The built-in `chart` scene already names its bars and points.

| Field | What to write |
| --- | --- |
| `name` | What the thing is, in the language of the deck, such as `building`. Required. |
| `id` | The number or key that separates things with the same name. Keep it with the same thing at every progress, even while something else covers it. Prefer a stable key from the data. When the input has only an array index, include labels that help identify the original entry. |
| `data` | A few short facts a person would mention, such as `{ floors: 11 }`. |
| `from` | Where the deck keeps this thing's value, as a JSON pointer that starts at the segment's `props`, such as `/floors/5`. Leave it out when no single place holds the value. |

For repeated values, include context such as the category and series of a chart point or the row and column of a table cell. Use separate pointers for parts that read separate values, such as an image and its caption. An array position identifies a source value in that version of the deck. After reordering data, verify the label and value at that pointer before using it to edit.

Things with the same name and `id` count as one thing. Write only what the audience may read, because names and data stay in the scene when you bake a deck.

## Name HTML and SVG

Put the name on the element that holds the whole thing.

```svelte
<g data-object="building" data-object-id={i + 1} data-object-from="/floors/{i}" data-object-floors={floors[i]}>…</g>
```

Any other `data-object-<key>` attribute is data. HTML lowercases attribute names, so use lowercase keys. The text inside a named element is sent as well. An element that only shows a value can carry `data-object-from` without a name.

## Name what you draw on a 2D canvas

Wrap the drawing code of one thing in `drawObject`. On screen it just calls your function. When someone points at the canvas, the hub repeats the drawing on a hidden copy to see what covers that point, so there is no outline to calculate.

```ts
import { drawObject } from '@presentation-hub/scene-kit';

drawObject(context, { name: 'building', id: i + 1, data: { floors: floors[i] }, from: `/floors/${i}` }, () => {
	drawWalls(context, i);
	drawRoof(context, i);
});
```

- Wrap every part of the thing, including its text. A part you leave out is sent as an unnamed shape. You can also use several calls with the same name and `id`.
- Anything drawn by a nested call belongs to the inner thing.
- Wrap the call that puts the thing on the visible canvas. The hub does not look at names inside a second canvas that you copy with `drawImage`.

## Name what you draw with WebGL

The hub cannot look inside a WebGL picture. Without this step a point on it is sent as a plain region. Return `objectAt(x, y)` from `mount`, or call `useObjectAt` once while the Svelte component is created. Use the picking code of your 3D library.

```ts
import { useObjectAt } from '@presentation-hub/scene-kit';

useObjectAt((x, y) => {
	const hit = pick(x, y);
	return hit && { name: 'building', id: hit.number, data: { floors: hit.floors }, from: `/floors/${hit.number - 1}`, rect: outline(hit) };
});
```

`x` and `y` are logical pixels from the top left of the scene. Return the frontmost visible thing in the last drawing, or `null`. `rect` holds the `x`, `y`, `width` and `height` of its visible outline in the same units.

Answer only for the WebGL picture. The hub looks first at the text, shapes and 2D canvases in front of it. It sends the line of the canvas element with your answer. When two WebGL canvases cover the same point it cannot tell which one drew the thing, so it leaves the line out. Give an HTML or SVG label that stands on a thing the same `data-object` and `data-object-id` as the thing. Otherwise a click on the label is sent as its text.

## Fix object-name findings

The render check never asks for a name. It stops a name that would point the reader at the wrong thing. It looks at the default theme on the 1280 × 720 canvas at progress 0, 0.5 and 1, and saves no screenshot.

| Finding | Repair |
| --- | --- |
| `이름이 빈 물체가 있다` | Write the name or remove the attribute or `drawObject` call. |
| `같은 이름이 여럿인데 번호가 없는 것이 있다` | Give each thing its own `id`. |
| `같은 번호에 다른 값을 적었다` | Two things share an `id`, or two parts of one thing disagree. The message shows both values. |
| `적은 자리 … 에 덱의 값이 없다` | Correct the pointer. It starts at the segment's `props`, and list items count from 0. |

## Know the limits

The hub sends a plain region instead of guessing in these cases.

- The canvas element is rotated, or has padding or a border.
- `object-fit` keeps the proportions of a canvas whose shape differs from its box.
- The canvas is shown at less than one sixteenth of its pixel width or height.
- The copy draws a different picture from the one on screen, because the scene does not depend on its inputs alone.
- A WebGL canvas without `preserveDrawingBuffer: true` stands in front of something else, and `objectAt` gives no answer. After such a canvas is shown, the hub reads it as empty and cannot tell what it covers.

Elements with `pointer-events: none` are skipped, and the thing behind them is picked. Use that property only on decoration.

Check picking against the stopped picture at the intended progress. The presentation request and the T3 Code annotation tool can each freeze the scene while you point.
