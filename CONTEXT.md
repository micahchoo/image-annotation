# Image Annotation: words

Use these words in code, UI text and docs. Decided 2026-09-27 (grilling on the
region-note model); the old words are listed so nobody brings them back.

**Image.** A picture in the vault. A web image becomes a **snapshot**: a local
copy, saved once per content hash.

**Page.** One page of a PDF. It is an image like any other: regions are on it, and the
owner reads “paper.pdf, page 3”. No file holds it, so it is drawn when it is wanted. The
plugin never writes a PDF. In code, the path of a page is `paper.pdf#page=3`, and only
`page-paths.ts` takes such a path apart.

**Source note.** The note an image came from. An image may have none.

**Region.** A part of an image, marked with a **shape** (a rectangle or a
polygon). A region *is* its **region note**: the note's name is the region's
title, its properties hold the image, the source note and the shape, and its
body is what the owner writes about the region. Rename the note and the region
is renamed; delete the note and the region is deleted.

**Crop block.** The empty `image-region` code block at the top of a region note.
It draws the region's crop from the note's own properties.

**Embed.** How a region appears in writing: `![[Eyes]]`, Obsidian's own note
embed, which shows the crop block and the text. `[[Eyes]]` is the collapsed
form. Obsidian's backlinks answer "where is this region used?".

**Duplicate.** A second region note with the same image and shape and no text.
It is how the owner says something different about the same part of a picture.

**Editor.** The tab where the owner draws, changes and lists the regions of one
image.

**Wall of regions.** The tab that shows every region by its crop, for an owner
who knows what a region looks like and not its name. The owner reads “Image
regions”; the command is **Browse image regions**.

**Filter.** What limits the wall to one image, one source note or one tag. In
code, a limit.

**Whole image.** The zoom at which all of the image is in view. In code, zoom 1.

**100%.** One pixel of the image is one pixel of the screen. The owner reads
this number; it is not the zoom in code. A page has 300 pixels to the inch.

**Overview.** The small copy of the whole image, with a frame around the part in
view.

**Coarse copy**, **sharp part.** What the editor draws in place of an image that
is too large for the browser's own way: all of it with few pixels, and the part
in view with all of them.

**Comparison.** Regions beside each other in one tab, at the same time. It is
kept as a note that embeds them; the tab remembers only how they are looked at.

**Same size**, **same scale.** Two ways to see a comparison. Same size: each
region fills its place. Same scale: one pixel of each image is equally large.
That is the true scale only when the images have the same resolution, which the
plugin does not know.

**Numbered picture.** A new image file for a person without the vault: the image
with a number on each region, and a legend. It does not follow later changes.

**Legend.** What each number of a numbered picture means: the name of the region
and its words, without Markdown signs and without comments. When it is not sure
what is hidden in a note, the legend has none of its words, and the window says so.

## Retired words

**Connection**, **attachment**, **caption**, **caption file**, **reference
block**: the pre-0.2 model, where one region had a separate caption file for
every note it was attached to. Replaced by the region note and the embed. Old
data is not migrated; version 0 allowed that.
