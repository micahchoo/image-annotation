# Image Annotation guide

## Regions are notes

A region is a part of an image, and each region is one note.
The note's name is the region's title. Its properties hold the image, the source note, and the shape.
Its body starts with the crop block, then holds what you write.

Rename the note, and the region is renamed. Delete the note, and the region is deleted.
Obsidian updates links in both cases, as it does for any note.

## Put a region into your writing

Embed the region note: `![[Eyes]]`. The embed shows the crop and your text.
A plain link, `[[Eyes]]`, shows the crop when you hover over it.

There are five ways to add the embed:

- In the editor, select the region, then select **Insert in <note>**. The embed goes on a new line at the cursor of the note you were last in. Region notes do not count. If that note is in reading view, the embed goes at its end.
- Select **Insert in…**, or right-click the region and select **Insert in note…**, then choose any note. The embed goes at the end of that note.
- Drag the region's name from the editor's list into a note.
- Run **Image Annotation: Insert image region** in a note and choose the region. The list shows the crop of each region.
- Type `![[` and the region's name.

To see every note that uses a region, look at the region note's backlinks, or at **Used in** in the editor.

## Say something different about the same part

A region has one text. To write something different about the same part of an image, duplicate the region.
Right-click it and select **Duplicate**. The copy has the same image and shape, and no text.

## The source note

The `source` property links to the note the image came from. The plugin fills it in when it can:

1. From the note you right-clicked the image in.
2. From another region of the same image.
3. From a web image's local copy, whose name starts with its source note.
4. From the one note that embeds the image in its text.

When several notes embed the image, the plugin asks which one it came from, once per editor tab.
When it cannot tell, `source` stays empty. Fill it in yourself; the property field suggests notes.

Local copies saved before version 0.2 are named with a hash, so rule 3 cannot read them.

## Find a region again

Run **Image Annotation: Browse image regions**. A tab opens with a crop of each region, the newest first. Below each crop are the region's name and its image.

| To do this | Do this |
| --- | --- |
| Open a region in the editor | Select its crop |
| Open its note, or insert it in a note | Right-click the crop. On a phone, press and hold it |
| Find words | Type them in the search field. Each word can be in the name, the image name, the source note, a tag or the text |
| Put the regions in groups | Select **By image** or **By source note**. The title of a group opens its image or its note |
| See only one image, source note or tag | Select **Filter…**, or right-click a crop and select **Show only** |
| Take a filter away | Select it beside **Filter…** |
| Compare regions | Select **Select**, or hold Ctrl (Cmd on a Mac) and select the crops. See [Compare regions side by side](#compare-regions-side-by-side) |

When you search, a region with the words in its name comes first. If only the text has the words, you see that part of the text below the crop.
A filter on a tag also shows the tags below it: `#body` shows `#body/hand` too. With two filters, you see the regions that fit both. If you rename the image or the source note of a filter, the filter follows it.
The search ignores accents: `istanbul` also finds “İstanbul”. If two images have the same name, **Filter…** shows their folders too.

**With keys:** type words and press Enter to open the first region. Press Down to go to the crops, and use the arrow keys, Page Up, Page Down, Home and End. Enter opens a region. Ctrl+F (Cmd+F on a Mac) goes to the search field, and Esc empties it.

**A region that cannot be shown** has an icon and the reason in place of its crop. Select it to go to its repair. If you know that an image is damaged, replace its file, and the crops come back.

When a sync brings or deletes regions, what you look at stays in its place. For half a second after such a change, a click does nothing, so that you do not open another region by mistake.
The tab remembers the words, the order, the filters and the place, also after Obsidian starts again.

The crops are made while you look, and are not kept on the device. A crop on a very large scan can take a second. On a phone, an image with more than 50 million pixels is not opened for this tab; you see the name, and you can open the region.

## Compare regions side by side

You marked a hand in one portrait and a hand in another. A comparison shows them in one tab, at the same time.

**Choose the regions.** There are four ways:

- Run **Image Annotation: Compare image regions**. The tab with all crops opens. Select the crops, up to 12, then select **Compare**. The number on a crop is its place in the comparison.
- Open a note that embeds two or more regions, and run the same command. You can also right-click the note in the file list and select **Compare its image regions**.
- In the editor, right-click a region, select **Compare with…** and choose another region.
- In a comparison, select **Add…** to add one more region.

**Choose the size.**

| Button | What you see |
| --- | --- |
| **Same size** | Each region fills its place, so you can compare the forms |
| **Same scale** | One pixel of each image is equally large. This is the true scale only if the images have the same resolution, for example pages from one scanner. The plugin does not know the resolution |

The number below an image tells how large you see it: at 100%, one pixel of the image is one pixel of the screen.

**Look closely.** The images zoom and move together. To move one image alone, select the button with the link; select it again to move them together from there.

| To do this | Mouse | Finger | Keys, on an image |
| --- | --- | --- | --- |
| Zoom | Ctrl (Cmd on a Mac) and the wheel | Two fingers | + and − |
| Move | Drag, or turn the wheel | Drag | Arrow keys. With Shift, a longer way |
| Go back to the regions | **Back to the regions** | **Back to the regions** | 0 |

If the comparison is longer than the tab, the wheel scrolls the tab. On a phone, drag the words below the images to scroll.

**Write what you see.** The words below an image are the text of its region note. Select the name of the region to open that note beside the images. On a phone, the note opens in a tab of its own.

**Keep the comparison.** Select **Keep in a note**. You get a normal note with one embed for each region, such as `![[Seal of 1201]]`, and you can write between them. A region that the plugin cannot read is in the note too, and is shown there when you have repaired it. If the note of a region is gone, a notice says so. The note works without this plugin's comparison: it shows the regions one below the other. From then on, the tab shows the regions of that note. **Add…** puts the new region at the end of the note. **Take away** takes a region out of the tab, and the note keeps it.

A comparison that you do not keep stays in its tab, also after Obsidian starts again. It is gone when you close the tab.

You cannot turn an image, lay one image over another, or measure in centimetres.

## Make a numbered picture

A person who does not have your vault cannot see your regions. A **numbered picture** is one image file that shows them: the image, a number on each region, and a **legend** that says what each number means.

1. Open the image in the editor and select **Make a numbered picture**, above the list of regions. You can also run the command, or right-click an image that has regions.
2. A window shows the picture as it will be saved. Select the picture to see it larger.
3. Choose what is in it:

| Choice | What it does |
| --- | --- |
| **Title** | The line above the image, and the name of the file |
| **Text** | Only the names, the start of each text (240 letters, or 120 with more than 24 regions), or all of each text |
| **Order** | The numbers go from top to bottom, or the oldest region is first |
| **Web address** | For a web image: the address below the legend. A password in it and the part after a question mark are left out. Clear the field to show no address |
| The boxes | Clear a box to leave a region out |

4. Select **Save picture**. The new file is beside the image, and opens in a tab. For a page of a PDF, it is beside the PDF. For a web image, it goes where Obsidian puts attachments.

**Copy picture** puts the picture on the clipboard, to paste in a mail or a document. Obsidian on a phone cannot do this. **Copy text** copies the legend as plain text.

Read the legend before you give the picture away: it shows what you wrote in your region notes. These things are not in it:

- Comments (`%%…%%` and `<!-- … -->`), properties, embeds and images.
- The address of a link, or the note that it leads to, if the link has a text of its own. A link without one shows the name of the note or the address, as in Obsidian.
- Code blocks with a language, because they can be queries. The region then has the mark **Code left out**. Code blocks without a language are in the legend.

Sometimes the plugin cannot be sure what is hidden in a note: for example, one `%%` without a partner, a comment beside code in a list, or HTML. Then no text of that region is in the legend. The region has the mark **Text left out**, and the window says how many there are. To get the text in the legend, make the note simpler and open the window again.

The paper is always white, also in a dark theme. If a region is very small, its number is beside it with a line, and the legend shows the region large, if there is room. If the texts are too long for one picture, they are cut, or only the names are there. The window says so. One picture can have 400 regions at most.

The longest side of the image is at most 3500 pixels in the picture, which is sharp on a sheet of A4. A photo becomes a JPEG file, and a drawing a PNG file. A drawing of more than 8 MB as PNG also becomes a JPEG file. The numbered picture does not follow later changes: make a new one. The original image and your notes do not change, and the plugin sends nothing.

On a phone, an image with more than 50 million pixels cannot be opened for this. Use a computer.

## Edit a region

[Find the region](#find-a-region-again) and select it, or select the button on its crop.
The editor opens in a tab with the region selected.

- To change the shape, drag the region or one of its handles. When you release the pointer, the editor writes the change to the note, and the line below the image says “Saved”. For an exact edge, use [the arrow keys or numbers](#draw-and-change-regions-with-keys).
  If two regions have the same shape, as after **Duplicate** or when a sync makes a conflict copy, select one in the list first.
- To rename the region, double-click its name in the list, or press F2. Press Enter to save.
  If the name cannot be used for a note on every system, such as `.5 mm` or `left/right`, the editor offers the nearest one that can. Press Enter again to accept it.
- To draw the shape again, right-click the region and select **Redraw shape**.

To delete a region, select it and press Delete, or right-click it and select **Delete region**.
The editor tells you how many notes link to it. The region note goes to the trash, following Obsidian's trash setting.
Links to it stay, and show as unresolved. If Obsidian is set to delete files permanently, the plugin asks you first.

## Mark a page of a PDF

Obsidian can link to a page of a PDF, or to text that you select in it. It cannot link to a figure, a stamp or a handwritten line, and a scan often has no text to select. With this plugin you mark the part itself.

There are four ways to open a page in the editor:

- Open the PDF in Obsidian and select **Mark a region on this page** in the header of its tab. The page that you see most of opens.
- Run **Image Annotation: Mark a page of a PDF**. If a PDF is in front, its page opens. If not, choose a PDF: those that your note shows or links to come first.
- Right-click a PDF in the file list and select **Mark a page of this PDF**. The plugin asks for the page.
- Select the button on the crop of a region that is on the page.

In the editor, all is as with an image. Above the page are also:

| To do this | Do this |
| --- | --- |
| Go to the page before or after | Select the arrows, or press Page Up or Page Down while you see the whole page |
| Go to another page | Type its number and press Enter |
| Read the PDF at this page | Select **Open the PDF at this page** |

If another tab shows that page already, the editor goes to that tab.
A large page can take some seconds. The editor says “Opening page 4…” below the arrows. If you begin to draw or change something before the page is there, the page that you work on stays, and the editor says so. Select the arrow again when you are ready.

**What the note holds.** The region belongs to the page of the PDF: `image: "[[paper.pdf#page=3]]"`. The link opens the PDF at that page, and the backlinks of the PDF show all its region notes. The plugin makes no image file of the page, and never writes in the PDF.
A page has no pixels of its own. The plugin counts 300 to the inch, so a sheet of A4 is 2479 × 3508 pixels, and 100% is as large as a scan with that resolution. Text and lines stay sharp at each zoom. A photo in the PDF is as sharp as it was put in.

**Where the region shows.** In its note and in embeds, among the crops of **Browse image regions**, in a comparison and in a numbered picture, which is saved beside the PDF. Obsidian's own view of the PDF does not show the regions, because plugins have no public way to draw there.

**When the PDF changes.**

- If you rename or move it in Obsidian, the regions follow. If this was done outside Obsidian, **Repair image regions** proposes PDFs with the same name or the same size. One button leads all regions of that PDF to it, and each stays on its page.
- If a new version replaces the file, a region stays on the page with the same number. The plugin compares each page that has regions, and [asks you about those that look different](#if-a-picture-changes-under-its-regions). If a page was added before yours, change the number of the page in the `image` property.
- If the PDF has fewer pages now and yours is gone, the crop and the editor say so. A shape that you began there is kept on this device, and comes back when the page does.

These PDFs cannot be opened: one with a password, one that is damaged, and one of which only a part is there. The plugin says which it is. On a phone, a PDF of more than 100 MB is not opened.
If you use a version of this plugin before 0.12.0 on another device, it does not show these regions. It does not change their notes. Update the plugin there.

## Look closely at a large image

The number between the zoom buttons is the size at which you see the image. At 100%, one pixel of the image is one pixel of the screen.
You can zoom to 1600%, or to four times the whole image if that is more. From 400% on, each pixel of the image is a square.

| To do this | Do this |
| --- | --- |
| Zoom at a detail | Hold Ctrl (Cmd on a Mac) and turn the wheel. The point under the pointer stays where it is |
| Zoom with keys or buttons | Press + or −. What you work on stays where it is, or else the middle of the view |
| Move the image | Drag with the middle mouse button, with any tool. With the select tool you can also drag beside the regions |
| See the whole image | Press 0, or select the button for the whole image |
| See the image at 100% | Press 1 |
| See the selected region close up | Press Z, or right-click the region and select **Zoom to region** |

Close up, the region fills most of the view. The zoom stops at 200%, so a small region stays small and you see what is around it.

Press the same key again to go back to the place where you were. If you moved the image since, the key makes a new jump. **Z** also makes a new jump if you selected another region since.

While a part of the image is out of view, a small copy of the whole image shows where you are. Its frame is the part that you see.
On a computer it is below the list of regions, and you can select or drag a place in it. In a narrow window or on a phone it is over a corner of the image, and a finger goes through it.

When you open a region from its crop or from **Browse image regions**, the editor shows that region close up. It does this each time, but not while you draw or type in that editor.
The place where you look stays when you change tabs, change the size of the window, move the tab to another window, or close Obsidian.

You can write a smaller region when you zoom in, but not one of any size. A side of a rectangle needs a little more than a thousandth of that side of the image: 21 pixels on 20,000. An outline needs an area of 0.05% of the image. If a shape is too small, the editor tells you the least size.

**Very large images.** An image with more than 64 million pixels, such as a scan of 10,000 × 7,000, is shown in parts. After you zoom or move, a coarse copy is seen until the sharp part is there.
If the computer cannot make the copies, the editor uses the image itself, and the zoom ends at four times the whole image.
On a phone, an image with more than 50 million pixels cannot be seen at 100%. The zoom ends earlier, and the editor tells you where.

## Draw and change regions with keys

You can do all of the work in the editor without a mouse. Places are whole pixels of the image, counted from its left and top edge.
The line above the image shows them, and how long a step is. An arrow key goes one pixel. Shift and an arrow key go a longer step, about a fiftieth of what you see, so it gets shorter when you zoom in.

**To open an image:** run **Image Annotation: Annotate an image** and choose it.

**To draw a rectangle:**

1. Press R. Press an arrow key, and a crosshair shows in the middle of the view.
2. Move the crosshair to a corner. Press Space.
3. Move it to the opposite corner. Press Space.
4. Type a name. Press Enter.

**To draw a polygon:** press P, and press Space at each point. Press Enter to finish, type a name, and press Enter.

**To change a region:** press Tab until you are in the list, and select the region with Up and Down. Press Enter to go to it in the image.
The arrow keys now move all of it. Press C to hold a corner or a point, and the arrow keys move only that. Press C again for the next one.
If you drag a corner or a point with the mouse, it is held too. Then press an arrow key to put the edge on the exact pixel.

If you hold an arrow key, the editor writes the note once, after you release the key. Keys that you press while it writes wait for their turn. One Ctrl+Z takes all of it back. Single presses are one step for Ctrl+Z too, until you wait for a second or do something else. Esc, while you hold the key, also takes it back.

**To use numbers:** select a region and press N, or right-click it and select **Set position and size…**. Change the numbers and press Enter.
A rectangle is `left top width height`, such as `120 80 640 480`. A polygon is one pair for each point, such as `120,80 760,80 400,560`.
With a drawing tool, N makes a new region from numbers.

**To draw the same shape again:** select a region and press S. The arrow keys, a click or a drag bring the copy to its place. The new region has its own name and note.

A region must be wider and higher than a thousandth of the image. On an image 1000 pixels wide, that is 2 pixels.

## What you began and did not save

If you close the tab, or if Obsidian ends, while a shape has no name yet, the editor keeps the shape. It also keeps numbers that you typed.
A name that you type in the list is saved when you close the tab. If Obsidian ends before that, the editor keeps the name.
What it keeps comes back when you annotate that image again on this device. Press Esc to discard it.
A name that came back is saved only when you press Enter in its field. If you go elsewhere, the row of the region shows the name, and **Rename** goes on with it.

There are limits:

- A device keeps the last 100 of these. When there are more, the oldest ends, and a notice says which image it was on.
- If you took back points of a polygon with Ctrl+Z and Obsidian then stops suddenly, those points can come back.
- If the computer stops suddenly, the last seconds can be missing.
- If the device cannot store them, they stay only until Obsidian closes. A notice says so when you close the tab.

## When a sync changes a region that you are changing

While you draw a region again, or type its name or numbers, a sync can bring another shape or name for it. The editor then shows the newer one beside yours. Select **Keep the newer one** or **Use mine**. Enter in the field writes nothing until you choose.

While you drag a region or hold an arrow key, the editor asks nothing. Your shape replaces the newer one when you release the pointer or the key. Press Ctrl+Z to get the newer shape back.

If the image file was written again meanwhile, the editor tells you to look at the shape before you save it.

## Undo and redo

Press Ctrl+Z, or select **Undo**, to take back your last change in the editor: a drawing, move, new shape, redraw, new name, duplicate, or delete.
Press Ctrl+Shift+Z or Ctrl+Y, or select **Redo**, to make it again. On a Mac, use Cmd in place of Ctrl.
The line below the image says what was undone. The button's tooltip says what comes next.

- Undo of a delete writes the region's note again at the same path, with the same text. Links and embeds to it work again. This also works if you emptied the trash. If the note went to the trash, a copy stays there.
  If the image or a linked file was renamed or moved after the delete, the links in the note change to follow it. If the image is gone, the note comes back, but the region shows only when the image is in the vault again.
- Undo of a drawing or a duplicate deletes the note it made. If you have written in the note since, undo refuses.
- Undo of a new name renames the note back, and links follow as they do for any rename.
- Undo of a move or a new shape changes only the `shape` property. Text you wrote in the note stays.

Undo refuses, and changes nothing, when it is not safe:

- Another note is now at the path or has the old name. Rename or move that note, then undo again.
- The region's note is away, and only a copy of it is there, such as a conflict copy. Undo again when the note is back.
- The shape, name, or note was changed somewhere else, such as by hand, by sync, or in another tab. Undo then forgets that step, so you can undo the older ones.

Ctrl+Z works on regions only while the editor has the focus. In a name field it undoes typing, and in a note it undoes the note's text.
While you draw a polygon, Ctrl+Z takes back the last point. While you draw a rectangle with keys, it takes back the first corner.
Text or embeds you add to other notes are not in this history. Undo them in those notes.

If you hold Ctrl+Z while you draw a polygon, it stops when the points are gone. Press it again to undo saved changes.

Each editor tab has its own history of up to 100 changes for each image. Two tabs on one image each undo their own changes.
The history ends when you close the tab, restart Obsidian, or turn off or update the plugin.

## Repair regions that cannot be shown

A region needs its image, and properties that can be read. If one of them is wrong, the region leaves the editor, but its note keeps your words.
A notice tells you once. If the image was not there since Obsidian started, the notice comes after Obsidian was open for ten minutes, because a sync can still bring the image. To see the list at any time, run **Image Annotation: Repair image regions**, or select **Repair…** in the region's note or in the editor.

| What happened | What the plugin proposes |
| --- | --- |
| The image was renamed or moved outside Obsidian, or deleted | An image with the same name, or with the same size in bytes. You can choose another |
| The link leads to a PDF and names no page | The first page. Look if the outline fits, or write the page in the link: `[[paper.pdf#page=3]]` |
| The shape cannot be read, or goes outside the image | The shape you wrote without its fault, the shape it had before, or the whole image |
| Another image now has the name of an image that is gone | That image, or another. You decide |
| The note has no `region_id` | The one it had, or a new one |
| The image link has no quotation marks | The same link with quotation marks |
| Obsidian cannot read the properties | A change of the lines at fault, which it shows first |
| All properties of the note are gone | Nothing. Obsidian's File recovery can have an older version of the note |
| The note's name starts with a dot | The nearest name that Obsidian shows |

The outlines on a proposed image are your regions. If they do not fit the picture, it is not the right image.
Nothing is written until you select a button. **Repair those** takes, in one step, only the repairs that are certain: a `region_id`, quotation marks around a link, or a hidden name.
It never takes an image. Two pictures can have the same name and the same size, so look at each one first. One button then repairs all regions of that image.

A proposal from before, such as the old shape, comes from `Image Annotation/index.json`. If that file was deleted, or the region broke before version 0.5, there may be none.
An image that you moved to another folder often needs no repair, because a link with only a name still finds it.

Press Ctrl+Z, or select **Undo**, to take a repair back. This works until you restart Obsidian, even if you close the list.
If a repair could change another property, the plugin does not propose it. Open the note and correct it.

## If a picture changes under its regions

A region is kept as fractions of the image's width and height. If the file gets another picture, the region stays at the same fractions, on something else.
The plugin compares the picture in the file with a small copy of the one that the region was on. It tells you once when it cannot show that the region is still on the same part. While the list of regions to repair is in front, the notice waits. It comes when you close the list or go to another tab.
The question ends when you draw the shape on the new picture, press **Leave … as they are**, or lead the region to that image with a repair, and when the old picture is back. It does not end when the image is renamed, when a sync brings it, or when you undo your change.

Run **Image Annotation: Repair image regions**, or select **Look…** in the notice, in the region's note or in the editor.

| What happened to the picture | What the plugin does in nearly all cases |
| --- | --- |
| Another size, compression or contrast, or only the metadata | Nothing. The regions are right |
| Cropped, a margin added, mirrored, turned, tilted or bent | Tells you |
| Something drawn on it | Can tell you about the regions that it touches. If the picture has little in it, it can tell you about all of them |
| The same page with other content, such as another line of text | Tells you about the regions on that content, if it is large enough to show in a small copy |
| Another picture | Tells you |

The list shows the picture before and now, with the outlines of your regions on both.

- **Open in the editor** lets you correct the regions. A region that you change there is right for the picture that you see. If the file is written again before you save a shape, the shape belongs to the picture that you began it on, and the plugin asks about it.
- The button **Leave … as they are** says that all these regions are right on this picture. Press Ctrl+Z to take that back. It changes no note.

If you change the link in a region's note to another image yourself, the plugin asks about that picture too.

The plugin does not move the regions for you. On a page that repeats, such as a form, a wrong place can look as right as the true one.

If the shape or the image in a region's note was changed since the list showed it, the plugin takes no answer for that region, and says why.

No notice does not prove that the picture is the same. The plugin compares copies of 160 pixels, and these changes can be too small for them:

- other digits or small letters, such as one other number in a table,
- another colour that is as light as the old one,
- another page or screenshot with the same layout, under the parts that look alike,
- a tilt, a turn or a cut that a plain or very soft picture hardly shows,
- lines, squares or stripes that moved by about one whole line, because the page looks the same then,
- another picture in the place of one that has nearly nothing in it, or only very faint things,
- another picture that looks nearly the same as the old one. In a test, 15 of 470 regions on such pictures came without a notice.

There are four more cases without a notice:

- A shape that you type in a note, or that comes from another device, is taken as right for the picture that is there then.
- A picture that changed before the plugin read it for the first time is taken as it is.
- If you copy a region while the plugin asks about it, the plugin asks about the copy too. But if the image was also renamed by a sync, or you changed the link by hand, the copy is taken as right.
- If you take back **Leave … as they are**, and a sync then brings an older `index.json`, the answer in it counts again.

If two devices see the change, each tells you, until one of them has your answer and sync brings it to the other. A device that still has version 0.5.0 removes the answers from `index.json`, so update all your devices.

### What is remembered, and what it costs

For each image with regions, the plugin keeps a copy that is 160 pixels wide or high, about 5 KB, in the storage of Obsidian on this device. It is not in the vault and is not synced. If the system clears that storage, the plugin begins again with the pictures as they are then.
It reads each image once after you install it, one at a time, with rests between them. After that it reads an image only when its size or date changed. On a phone it rests longer, and it stops while Obsidian is in the background. A file that is saved often, such as a drawing, is read less often, also while it is open in the editor. When you begin a shape on it, the plugin reads it at once.
In a large vault, the first look takes many minutes. During that time, a notice about a changed picture can take more than a minute and a half.
It does not read images above 300 MB or 250 million pixels, or above 40 MB or 50 million pixels on a phone. The end of the list names the images with regions that are too large or that cannot be opened. The plugin notices no change of them. It tries an image that it cannot open again when the file changes, and once after each start of Obsidian.

A phone can keep a short film, or a second picture, in the file of a photo. In a JPEG or PNG file, the plugin compares only the picture that you see. Another film behind the same picture changes nothing. If the end of the picture is missing in a file, the plugin waits a minute for the rest. Then it compares what is there.

To stop this, turn off **Settings → Image Annotation → Notice changed pictures**. That deletes the copies, everything else the plugin remembered of the pictures, and your answers in `index.json`. If you sync the plugin's settings, this happens on your other devices too.

## Editor keys

Press **?** in the editor, or select **All keys**, to see this table there. On a Mac, use Cmd in place of Ctrl.

### Anywhere in the editor

| Key | Action |
| --- | --- |
| V | Select and change regions |
| R | Draw a rectangle |
| P | Draw a polygon |
| Tab | Go to the tools, the image, and the list |
| Esc | Discard the drawing, or keep the old name |
| Ctrl+Z | Undo. While you draw, take back the last point or corner |
| Ctrl+Shift+Z or Ctrl+Y | Redo |
| + / − | Zoom in, zoom out |
| 0 | See the whole image. Again: go back |
| 1 | See the image at 100%, one pixel for one. Again: go back |
| Z | See the selected region close up, at 200% or less. Again: go back |
| Page Up / Page Down | In a PDF: go to the page before or after, while you see the whole page |
| ? | Show this table |

### While you draw

| Key | Action |
| --- | --- |
| Arrows | Move the crosshair by one pixel of the image |
| Shift+arrow | Move it by a longer step. The line above the image says how long |
| Space | Place a corner or a point. The second corner finishes a rectangle |
| Enter | Finish a polygon. With the rectangle tool, the same as Space |
| N | Type the numbers of the shape, in pixels |

### With a region selected

| Key | Action |
| --- | --- |
| Arrows | Move the region, or the corner or point you hold, by one pixel |
| Shift+arrow | The same, by a longer step |
| C / Shift+C | Hold the next or the previous corner or point, then the whole region again |
| N | Type the position and size, in pixels |
| S | Draw the same shape again: arrows or a click bring it to its place, and Space puts it there |
| F2 | Rename the region |
| Delete | Delete the region |

### In the list

| Key | Action |
| --- | --- |
| Up / Down | Select the previous or the next region |
| Home / End | Select the first or the last region |
| Enter | Go to the selected region in the image |

If Obsidian or another plugin has one of the arrow keys, Home, End, Space, C, N, S or ? as a hotkey without Ctrl or Alt, that hotkey keeps it. The same is true for 1 and Z.
With no region selected, the arrow keys scroll a zoomed image.
Ctrl and the wheel zoom at the pointer.

## Fingers and pens

| Gesture | Action |
| --- | --- |
| Drag with a drawing tool | Draw a rectangle, or adjust the polygon point you just placed |
| Tap with the polygon tool | Place a point; tap the first point to finish |
| Tap with the select tool | Select a region |
| Drag the selected region or a handle | Move or reshape it. If another region is drawn over that place, tap it first to select it. If the region fills all of the view, the image moves and not the region |
| Drag elsewhere with the select tool | Move a zoomed image |
| Two fingers | Zoom and move the image, with any tool |
| Press and hold a region | Open its menu |

When a second finger lands, the change the first finger began is dropped. It does not go into the undo history.
Swipe outside the image to open Obsidian's sidebars.
While you name a shape, a touch on the image does not discard it. Select **Discard** to do that.

## Clean up snapshots

Run **Image Annotation: Clean up unused image snapshots** to review unused downloads and move them to trash.
The command checks again before removal. It keeps snapshots used by regions, notes, or canvases.
Open Markdown editor text also protects images that have not yet been saved.
Close the editor tabs before cleanup. Local images outside the snapshot folder are not candidates.

## Storage and sync

Region notes go in the folder set in **Settings → Image Annotation → Region folder**, `Regions` by default.
You can move a region note to any folder later.

The plugin also uses this folder:

```text
Image Annotation/
  index.json   a copy of the regions, for Image Graph and for repairs
  Media/       local copies of web images, named "<source note> - image - b2df.jpg"
```

The region notes are the record. The plugin rewrites `index.json` from them. It also keeps the last shape, image and `region_id` of broken notes, to repair them, and your answers about changed pictures.
Each region is its own file, so sync merges changes to different regions without conflict.

A web image saved from two notes is one local copy: the plugin compares the image's content, not its name.

A copy of a region note made with **Make a copy** becomes a separate region with its own `region_id`.

Rename images inside Obsidian while the plugin is enabled, so the `image` property follows. If you did it elsewhere, see [Repair regions that cannot be shown](#repair-regions-that-cannot-be-shown).
If an image gets another picture, see [If a picture changes under its regions](#if-a-picture-changes-under-its-regions).

## Web images and privacy

The plugin downloads a web image only when you choose it for annotation.
The image website receives that request. The plugin does not upload notes or annotation data.
There are no accounts, telemetry, or remote processing services.

Web images must have a direct image URL. Supported formats are PNG, JPEG, WebP, GIF, BMP, and AVIF.
The plugin first asks the server for the image size and rejects declared sizes above 40 MB.
If the server omits or rejects that request, the plugin checks the downloaded bytes instead.
This fallback does not cap network transfer or peak memory use.
Local SVG images and pages of PDFs also work. Video and audio annotation are not supported.

## Upgrading from 0.1

Version 0.2 replaces captions and attachments with region notes. Old data is not converted.
Before its first write, the plugin copies the old index to `Image Annotation/index-0.1.json`.
Old caption files stay in the vault as ordinary notes. Old previews show as plain code blocks.
