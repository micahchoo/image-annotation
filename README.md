# Image Annotation

Mark part of an image or of a PDF page. The part becomes a note you can write in and embed anywhere.

## What you can do

- Mark a rectangle, or draw an outline around an irregular shape.
- Mark a figure, a stamp or a handwritten line on a page of a PDF, also in a scan that has no text.
- Write about each region in its own note, named with the region's title.
- Embed a region in any note with `![[Eyes]]`. The embed shows the crop and your text.
- See where a region is used, through Obsidian's backlinks.
- Duplicate a region to say something different about the same part of an image.
- Draw and change a region with a mouse, a finger, a pen, or keys alone, to the exact pixel.
- Zoom into a large scan until each pixel is a square, and see where you are in the whole image.
- Find a region by what it looks like, among thousands of crops.
- Compare regions of different images side by side, at the same size or the same scale.
- Make a numbered picture: the image with a number on each region, and a legend, for a person who does not have your vault.
- Rename, reshape, or delete a region, and undo it. When you rename a region, links to it follow.

Images can come from your vault, or from web images in a note. The original image or PDF stays unchanged.

## Annotate your first image

1. Right-click an image in a note and select **Annotate image**.
   The image opens in an editor tab.
2. Drag over the detail you want.
3. Type a name for the region and press Enter.
4. In the region list, select **Open note**. The region note opens beside the image.
5. Write about the region.

To use the region in your writing, select **Insert in <note>** in the region list.
The embed goes into the note you last wrote in. To choose another note, select **Insert in…**; the embed goes at its end. You can also drag the region into a note, or type `![[` and the region's name.

For an irregular outline, press P or select the polygon tool. Click points around the detail. To finish, click the first point, double-click, or press Enter.

## Mark a page of a PDF

1. Open the PDF in Obsidian and go to the page.
2. Select the button **Mark a region on this page** above the PDF. The page opens in the editor.
3. Mark, name and write, as on an image. The arrows above the page go to the other pages.

The region belongs to the page: the link in its note opens the PDF there. The plugin never writes in the PDF. The [guide](docs/guide.md#mark-a-page-of-a-pdf) tells you more.

## Look closely at a large image

1. Hold Ctrl (Cmd on a Mac) and turn the mouse wheel over the detail. The point under the pointer stays where it is.
2. Drag with the middle mouse button to move the image, with any tool.
3. Look at the small copy of the whole image. Its frame shows the part that you see. Select a place in it to go there.
4. Press 0 to see the whole image. Press 0 again to go back to the detail.

Press Z to see the selected region close up. The [guide](docs/guide.md#look-closely-at-a-large-image) tells you more.

## Find a region again

1. Run **Image Annotation: Browse image regions**. A tab opens with a crop of each region, the newest first.
2. Look for the crop. If you know a word from the name, the text, the image name or a tag, type it.
3. Select the crop. The editor shows the region close up.

Right-click a crop to open its note, to insert the region in a note, or to see only the regions of the same image. On a phone, press and hold it. The [guide](docs/guide.md#find-a-region-again) tells you how to group and filter the regions.

## Compare regions side by side

1. Run **Image Annotation: Compare image regions**. The tab with all crops opens.
2. Select two or more crops, up to 12, and select **Compare**. The regions are beside each other, each with your words below it.
3. Hold Ctrl (Cmd on a Mac) and turn the mouse wheel to zoom. Drag to move. All images zoom and move together.
4. Select **Keep in a note** to get a note that embeds these regions, and write in it what you see.

If a note already embeds two or more regions, open that note and run the same command. The [guide](docs/guide.md#compare-regions-side-by-side) tells you more.

## Give an annotated image to another person

1. Run **Image Annotation: Make a numbered picture** on an open image, or select the button with a numbered list above the region list.
2. Look at the picture. Each region has a number, and the legend shows its name and the start of your text.
3. Clear the box of a region that you do not want to show. Then select **Save picture**.

You get a new image file beside the original. The plugin does not send it. The [guide](docs/guide.md#make-a-numbered-picture) tells you more.

## Use the keyboard

1. Run **Image Annotation: Annotate an image** and choose the image.
2. Press R for a rectangle. Move the crosshair with the arrow keys. Shift makes the step longer.
3. Press Space at one corner, then at the opposite corner.
4. Type a name for the region and press Enter.

To change the region, press the arrow keys. They move it by one pixel of the image. Press C to hold a corner, and they move that corner.
Press N to type the position and size in pixels, and S to draw the same shape again.
Press **?** to see all keys. The [guide](docs/guide.md#draw-and-change-regions-with-keys) explains them.

If you close the tab before a shape has a name, the shape comes back when you annotate that image again on this device.

## Use a phone or tablet

1. Press and hold an image in a note, then select **Annotate image**.
2. Drag with one finger to draw. Use two fingers to zoom and to move the image.
3. Type a name at the top of the editor and select **Save**, or select **Discard**.

For a polygon, tap to place points, then tap the first point or select **Finish**.
To change a region, tap it, then drag it or a handle. Press and hold it for its menu. A pen draws as a finger does.

## Change a region

[Find the region](#find-a-region-again), or select the button on its crop.

- To change the shape, drag the region or its handles, or press the arrow keys. When you release the pointer or the key, the editor writes the change to the note.
- To rename, double-click the name in the list or press F2.
- For more, right-click the region: Duplicate, Redraw shape, Open source note, or Delete region.

Deleting a region deletes its note, as Obsidian's trash setting says. Links to it stay, and show as unresolved.
To take a change back, press Ctrl+Z (Cmd+Z on a Mac) or select **Undo** in the editor. Undo also brings back a deleted region, with everything you wrote in its note.

## If a region is not shown

If an image is renamed outside Obsidian, or a property is damaged, its regions cannot be shown. Your words stay in their notes.
The plugin tells you once. Run **Image Annotation: Repair image regions** to see each region, the reason, and a repair to accept or undo.

## If a picture changes

If you crop or turn an image, or put another picture in its file, its regions mark something else. The plugin tells you once, if the change is large enough to show in a small copy of the picture.
In **Repair image regions** you see the picture before and now, with your regions on both. Correct the regions in the editor, or leave them as they are. The plugin does not move them for you.

## The region note

| Property | What it holds |
| --- | --- |
| `image` | The image, or the page of a PDF, that the region is part of |
| `source` | The note the image came from |
| `shape` | The outline, in fractions of the image |
| `region_id` | A fixed name for the region, for other plugins |

The note starts with an `image-region` block that draws the crop. Write below it.

## Settings

**Region folder** sets where new region notes go. The default is `Regions`.
**Notice changed pictures** tells you when a picture changed under its regions. It does not see small changes, such as another digit in a table. For this, the plugin keeps a small copy of each image with regions, on this device only. Turn it off to delete the copies and your answers about changed pictures.

## Your annotations stay in your vault

Regions are ordinary notes. Without the plugin, a region note still shows its properties and your text.
When you annotate a web image, the plugin saves a local copy from its source website.
It does not upload your notes. There are no accounts, analytics, or paid services.

See the [guide](docs/guide.md) for keys, storage, and sync.
See [development instructions](docs/DEVELOPMENT.md) to build and check a release.

## License

[MIT](LICENSE). Created by Micah.

[Support development on GitHub Sponsors](https://github.com/sponsors/micahchoo).
