# Taste canvases

## Name the canvas and its origin

The example `ref:canvas "$CANVAS" --from site-coast --slug coast` assumes this checkout has the item `site-coast`. Pass `--from` the ID of a site, deck or effect item that is really there. Without `--slug` the last name of the input folder is used. A name that is already registered is never overwritten.

## Build the input folder

Put a picture at `images/sea.png` and write two text files in UTF-8. Give `index.html` at least one piece. Each piece has a unique ID made of lowercase letter and digit groups joined by single hyphens. Never nest pieces.

```html
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Colors of the coast</title></head>
<body>
<template id="heading"><h1>Sea and sky</h1></template>
<template id="sea"><img src="images/sea.png" alt="The teal water off the coast"></template>
<main></main>
<script src="canvas.js"></script>
</body>
</html>
```

`canvas.js` is a single classic script. It clones the pieces the document declares and shows the picture.

```js
for (const template of document.querySelectorAll('template')) {
  document.querySelector('main').append(template.content.cloneNode(true))
}
```

Write pictures as relative paths inside the folder, in the HTML or in CSS within the document. No external addresses, parent paths, symbolic links, inline scripts or modules. A picture address that code builds while running is not collected. A canvas with no pictures can be registered too.

## Check the registered item

- `detail.pieces` of `taste-coast` lists `heading` and then `sea`.
- `library/taste/coast/` holds only the two text files.
- Picture addresses have become `/media/<sha256>` and the originals are listed in the item's `media`.
- Refer to the sea piece as `item:taste-coast/sea`.

Reading the list runs no code. Viewing the document opens a dedicated read address in an iframe with `sandbox="allow-scripts"`. If the script returns 412, open the document again from the start.
