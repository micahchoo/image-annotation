# 0.12.0

Mark a figure, a stamp or a handwritten line on a page of a PDF. Tested on the desktop and in phone emulation, on Obsidian 1.16.2. Not tested on a phone or with a real screen reader.

- **Mark a region on this page** is a new button above a PDF in Obsidian. The page opens in the editor, and you mark, name and write as on an image. Before, you could link to a page or to selected text, and to nothing in a scan without text.
- The command **Mark a page of a PDF** does the same. PDFs are also in the list of **Annotate an image**, and in the menu of a PDF in the file list.
- In the editor you go from page to page with the arrows, with Page Up and Page Down, or by the number of the page. If a page is slow and you begin to draw, the page that you work on stays.
- The region belongs to the page. The link in its note opens the PDF there. The plugin makes no image of the page, and never writes in the PDF.
- The regions show in notes, among all crops, in comparisons and in numbered pictures. A page stays sharp when you zoom.
- If the PDF is renamed or moved, the regions follow. If a new version of it looks different on a page with regions, the plugin asks you. If it is lost, one repair leads all its regions to another PDF.
- The list of regions is now below the image when the tab of the editor is narrow. Before, it left almost no room for the image in a tab beside others.
- If the disk is full while a numbered picture is saved, no part of the file stays.
- **Keep in a note** keeps regions with properties that cannot be read. It says how many regions have no note any more. Before, it left them out and did not say it.
- In a numbered picture, Arabic and Hebrew words are now near their number.

Limits:

- Obsidian's own view of a PDF does not show the regions.
- If a new version of a PDF has a page more before yours, the region stays on the old number. Change the page in its `image` property.
- PDFs with a password cannot be opened. On a phone, a PDF of more than 100 MB is not opened.
- Versions of this plugin before 0.12.0 cannot show a region on a page. They do not change its note.

Region notes keep their format. The `image` property of a region on a page has the page in its link: `[[paper.pdf#page=3]]`.

# 0.11.0

Give an annotated image to a person who does not have your vault. Tested on the desktop and in phone emulation, on Obsidian 1.16.2. Not tested on a phone or with a real screen reader.

- **Make a numbered picture** is a new command. It makes one image file: your image with a number on each region, and a legend with the name and the text of each. Before, you could give away the image without the regions, or your notes without the places.
- You see the picture before it is saved. You choose the title, how much text it shows, the order of the numbers, and which regions are in it.
- If a region is very small, its number is beside it, and the legend shows the region large.
- **Copy picture** and **Copy text** put the picture or the legend on the clipboard.
- Comments in your notes stay out of the legend. If the plugin cannot be sure what is hidden in a note, it leaves out all text of that region, and the window marks the region. The original image does not change, and nothing is sent.
- **Browse image regions** and **Insert image region** show the folder of images that have the same name.
- Fixed: a new, renamed or repaired region could get the name of a note in another folder. Links to that note could then open the region. The region now gets a number after its name.
- Fixed: if you changed to another note in the moment of an insert, during a sync, the embed could go into the wrong note, or into none. It now goes to the end of the note that you chose. In our test this was 15 of 48 inserts, and is now 0.
- Fixed: if you split the editor while a finger held a region, and then lifted the finger without a movement, the region looked moved and was not saved.
- Fixed: an insert at the end of a note took away empty lines and spaces there.

Limits:

- A numbered picture does not follow later changes of your regions. Make a new one.
- A long text is cut if all of it does not fit in one picture. With very many regions, only the names are there. The window says so. One picture can have 400 regions at most.
- On a phone, an image with more than 50 million pixels cannot be opened for a numbered picture, and **Copy picture** is not there.
- Embeds, images and code blocks with a language are not in the legend.
- If the disk is full while a picture is saved, a part of the file can stay.
- If the tab of the editor is narrower than about 300 pixels, the list leaves almost no room for the image.

Region notes keep their format.

# 0.10.0

Compare regions side by side. Tested on the desktop and in phone emulation, on Obsidian 1.16.2. Not tested on a phone or with a real screen reader.

- **Compare image regions** is a new command. Select crops, up to 12, and see these regions beside each other in one tab, each with the text of its note below it. Before, you opened two editors, or looked at one crop after the other in a note.
- **Same size** makes each region fill its place. **Same scale** makes one pixel of each image equally large. That is the true scale only if the images have the same resolution, and the tab says so.
- The images zoom and move together, with the mouse, two fingers or keys. You can also move one image alone.
- **Keep in a note** writes a normal note that embeds these regions. Any note that embeds two or more regions is a comparison: open it and run the command.
- Select the name of a region to open its note beside the images, and write while you look.
- **Compare with…** in the menu of a region in the editor compares it with one other region.
- **Insert image region** now shows the crop of each region. Before, it showed only names.
- The search finds “İstanbul” when you type "istanbul". It ignores accents.
- If two images or two source notes have the same name, **Filter…** shows their folders.
- When you rename an image or a source note that you use as a filter, the filter follows it.
- Fixed: a region on an SVG file that has no width and height of its own had an empty card in **Browse image regions**.
- Fixed: when a sync wrote a note with Windows line ends while you repaired its region, a line of the sync could be lost. In our test this was 23 of 320 repairs, and is now 2. Obsidian itself can still lose such a line.
- Fixed: if the editor was split above or below while you dragged a region, the drag stopped, and could go on later with no button pressed. The drag now goes on.

Limits:

- You cannot turn an image, lay one image over another, or measure in centimetres.
- When a note with Windows line ends is open for editing and the plugin changes it, the note gets the line ends of Obsidian. Obsidian does the same when you type in it.
- If you split the editor while a finger holds a region, and then lift the finger without a movement, the region can look moved when it is not. It is not saved in the new place.
- On a phone, an image with more than 50 million pixels is not shown in a comparison.
- While you compare very large images, Obsidian uses more memory. With three images of 140 to 280 million pixels, it was at most 2.5 GB in our test, and 1.3 GB after the tab was closed.
- Obsidian with version 0.9.0 of this plugin shows a tab of a comparison as "Plugin no longer active". The note of a comparison works there.

Region notes keep their format.

# 0.9.0

Find a region by what it looks like. Tested on the desktop and in phone emulation, on Obsidian 1.16.2. Not tested on a phone or with a real screen reader.

- **Browse image regions** now opens a tab with a crop of each region, the newest first. Before, it was a list of names, and it ended after 100 regions.
- Select a crop to open that region in the editor, close up. Right-click it, or press and hold it on a phone, for more: open its note, insert it in a note, or show only the regions of the same image, source note or tag.
- The search finds words in the name, the image name, the source note, the tags and the text of a region. Before, it found only names.
- You can group the regions by image or by source note. With **Filter…**, you see only one image, one source note or one tag. You can use more than one filter.
- You can do all of it with keys. Type words and press Enter to open the first region, as before. The arrow keys go from crop to crop.
- A region that cannot be shown is there too, with the reason. Select it to repair it.
- When a sync brings regions, the ones that you look at stay in their place. The words, the order, the filters and the place are still there after Obsidian starts again.
- With 2,000 regions on 300 images, the tab opened in 0.04 seconds on our test computer, and the crops of the first screen were there after 2 seconds. Some of these images had 280 million pixels.
- Fixed: when a finger dragged a region and rested, and the view changed its size under it, the region did not follow the finger.
- Fixed: after Obsidian started again, the regions of an image could be in another order in the editor. They are now in the order in which you made them. While an image is open, a region that a sync brings goes last, so that the list does not move under your pointer.

Limits:

- A region on an SVG file that has no width and height of its own has an empty card in this tab. The note and the editor show it.
- When you rename an image or a source note that you use as a filter, the tab shows no regions. Remove the filter and choose it again.
- The crops are not kept on the device. They are made again when you open the tab again.
- On a phone, a region on an image with more than 50 million pixels has no crop in this tab. Its name is there, and you can open it.
- While the tab opens very large images, Obsidian uses more memory. In our test it was 0.9 GB before and 2.7 GB at most. Obsidian kept 0.3 GB of it after the tab was closed.
- If you put another tab beside the editor while a finger drags a region, the drag ends and the region stays where it was.

Region notes keep their format.

# 0.8.0

Zoom deep into large scans, and always know where you are. Tested on the desktop and in phone emulation, on Obsidian 1.16.2. Not tested on a phone.

- You can zoom until one pixel of the image is a square of 16 pixels on the screen. Before, the zoom ended at four times the whole image. On a map of 20,000 × 14,000 pixels, 13 pixels of the image were then still under one pixel of the screen.
- The number between the zoom buttons is now the true size: at 100%, one pixel of the image is one pixel of the screen. Before, 100% was the whole image.
- Ctrl and the wheel zoom at the pointer. The buttons and keys zoom at the region or crosshair that you work on, or at the middle of the view.
- While a part of the image is out of view, a small copy of the whole image shows where you are. On a computer, select a place in it to go there.
- **0** shows the whole image, **1** shows it at 100%, and **Z** shows the selected region close up, at 200% or less. The same key again takes you back, unless you moved the image or, for **Z**, selected another region. **Zoom to region** is also in a region's menu.
- When you open a region from its crop or from **Browse image regions**, the editor shows it close up.
- The place where you look stays when you change tabs, change the size of the window, move the tab to another window, or start Obsidian again, and when a sync writes the image or a note.
- Drag with the middle mouse button to move the image, with any tool. With the select tool, you can also drag beside the regions.
- On a computer, an image with more than 64 million pixels stops the editor for a shorter time. The editor makes a coarse copy and a sharp part of what you see, in a thread of its own. On our test computer, the longest stop while we zoomed a map of 20,000 × 14,000 pixels was 733 ms before and is 52 ms now.
- If a shape is too small for a region, the editor tells you the least size. Before, the shape was gone without a reason, or the message was about the number of points.
- With one finger on a selected region that fills the view, you now move the image. Before, there was no place to put the finger.
- Changed: the button for the whole image, and the key **0**, take you back when you use them a second time.
- Fixed: a picture that was renamed outside Obsidian and got its first name back in Obsidian showed no regions in an open editor tab.
- Fixed: the list of regions to repair, and of changed pictures, had another order after Obsidian started again.
- Fixed: each time the pointer rested on a region, there was an error in the developer console.

Limits:

- On a phone, the zoom of an image with more than 50 million pixels ends before 100%. The editor tells you where.
- A region still needs a side of a little more than a thousandth of the image, 21 pixels on 20,000, and an outline needs 0.05% of the area. Earlier versions cannot read a smaller one.
- On a phone on its side, the image is still only about 120 pixels high.
- After you move or zoom an image with more than 64 million pixels, you see a coarse copy for up to a second.

Region notes keep their format. A shape that you draw with a pointer close to an image with a side of 5,000 pixels or more now has five or six decimals and not four, as shapes made with keys have since 0.7.0.

# 0.7.0

Draw and reshape regions from the keyboard, to the pixel. Tested on the desktop and in phone emulation, on Obsidian 1.16.2. Not tested with a real screen reader.

- You can now do all of the work in the image editor without a mouse: open an image, draw a rectangle or a polygon, name it, find a region, move it, change its corners or points, delete it, and take that back.
- With a drawing tool, the arrow keys move a crosshair, Space places a corner or a point, and Enter finishes a polygon.
- With a region selected, the arrow keys move it. **C** holds one corner or point after the other, and the arrow keys then move only that. A corner that you dragged with the mouse is held too, so you can put it on the exact pixel with the arrow keys.
- An arrow key goes one pixel of the image. Shift and an arrow key go a longer step. The line above the image shows the place, the size and both steps in pixels, also while you drag with the mouse.
- **N**, or **Set position and size…** in a region's menu, opens a field with the shape as numbers. You can read, copy and change them. With a drawing tool, it makes a new region from numbers.
- **S**, or **Draw same shape again** in the menu, gives you a copy of the shape. Bring it to its place with the arrow keys, a click or a drag.
- A key that you hold is one change: the note is written once, after you release the key, and one undo takes all of it back. Single presses of the arrow keys are one undo too, until you wait for a second or do something else.
- Many small steps no longer push a deleted region out of the undo.
- If a region gets another name while you redraw it, the name field offers the new name. Before, it offered the old one, and Enter brought that back.
- If a region gets another shape or name from a sync while you draw it again, or type its numbers or its name, the editor shows both and asks which one stands. Enter does not write over the newer one. During a drag or while you hold an arrow key, it asks nothing: your shape replaces the newer one, and Ctrl+Z brings the newer one back.
- **?**, or **All keys** below the image, shows a table of the keys.
- The editor keeps a shape that you began and numbers that you typed when you close the tab or when Obsidian ends, and also a name when Obsidian ends. They come back when you annotate that image again on this device. A name that came back is saved only when you press Enter in its field. Press Esc to discard what came back.
- When you zoom with **+** or **−**, the region or crosshair that you work on stays in view.
- The part of the editor that has the focus shows a ring. The focus stays in the editor after each change and when you come back to its tab. The image is one stop of the Tab key, and the list of regions is another. In the list, the arrow keys go from region to region.
- A screen reader gets a name for the image and one message for each change, with the place in pixels.
- Changed: with a region selected in a zoomed image, the arrow keys move the region. Before, they scrolled the image. With no region selected, they still do. A hotkey of your own on one of the new keys keeps working in the editor.
- Fixed: after **Redraw shape**, a sync or a rename before your first corner took the drawing tool away, and your drag then moved the region.
- Fixed: an open list of broken or changed pictures kept old words, and an old name of a picture, until you opened it again.
- Fixed: in that open list, a changed picture that was written again with the same bytes said “Wait” until you opened the list again.
- An open list now waits two seconds before it says that a note is broken. A slow sync writes half of a note first, and that is no fault.

Limits:

- The keys work as soon as the image has the focus. If you type a text there that you meant for a note, such as "some words here", its letters choose tools, a space places corners, and Enter can make a region. Esc or Ctrl+Z takes it back.
- In a very narrow tab with large text, the line above the image has no room for the steps in pixels.
- If you close the tab while you type a new name in the list, the name is saved, as before.
- If a dialog or the command palette opens while you type a new name in the list, the name is saved and the focus is lost when the dialog closes, as before. Select the image or press Tab to go on.
- A device keeps the last 100 things that you began and did not save. When there are more, the oldest ends, and a notice says so. If the computer stops suddenly, the last seconds can be missing.
- If you took back points of a polygon with Ctrl+Z and Obsidian then stops suddenly, those points can come back.

Region notes keep their format. On an image with a side of 5,000 pixels or more, a shape made with keys or numbers has five or six decimals and not four, because four cannot name each pixel there. Version 0.6.0 reads these notes too.

# 0.6.1

Repairs of faults in 0.6.0. Update if you sync your vault. Tested on the desktop and in phone emulation, on Obsidian 1.16.2.

- **A change went to the wrong note.** A sync put a conflict copy of a region note beside the note. When you dragged the region again, the new shape was written in the copy. Now the change goes to the region that you selected. This also works after you rename the note, and for a region that you made with **Duplicate**.
- **Undo of a delete did not work after a conflict copy came.** Now the note comes back.
- If regions have the same shape and you selected none of them, the first drag moves nothing. It selects one, and a message says so. If a region note is away and only a copy of it is there, the plugin writes nothing and says why.
- **A held Enter key chose something that you did not see.** In the list of broken regions, it wrote the first picture in the note. In **Insert in…**, it added the region many times. On **Open note**, it wrote empty lines in the note. Now a key that you hold acts once.
- **A double click on "Insert in <note>" added the region two times.** Now a double click on a button acts once. On **Undo**, **Redo** and the zoom buttons, each click is still one step.
- **A sync took the keyboard focus** from a button in the editor or in the list. Now the focus stays, and the region stays selected.

Look for changes that went to the wrong note: find the notes with "conflict" in their names in your region folder, and compare their shapes with the first notes.

Region notes and `Image Annotation/index.json` keep their format.

# 0.6.0

Know when a picture changed under its regions. Tested on the desktop and in phone emulation, on Obsidian 1.16.2.

A region is a place in a picture. If you crop or turn the picture, or put another picture in the same file, the region stays at its place and marks something else. Before this version, nothing told you.

- When an image file holds another picture than the one you drew regions on, a notice says so, once, if the change shows in a small copy of the picture. This also works when the file changed while Obsidian was closed. On the desktop, the status bar shows how many pictures changed since you last looked at the list. The crop in a region's note and the editor of the image say it too.
- After a new size, another compression, more contrast, or a change of only the metadata, the regions are still right and there is normally no notice. A strong change of light, or a drawing over the picture, can bring one for a region that is still right.
- The question stays when the image is renamed by a sync or outside Obsidian, and when you undo a change or a repair. It ends when you draw the shape on the new picture, press **Leave … as they are**, or lead the region to that image with a repair, and when the old picture is back. If you change the image link in a region's note yourself, the plugin asks about that picture too.
- If the file is written again while you draw, the shape belongs to the picture that you began it on, and the plugin asks about it. A line below the image tells you to look at your shape. On a phone on its side, a notice does.
- The plugin compares small copies of 160 pixels, so it does not notice everything. A few other digits in a table, other small letters, another colour that is as light as the old one, another screenshot of the same program, or another picture that looks nearly the same can come without a notice. The same is true when lines, squares or stripes moved by about one whole line. A shape that you type in a note, or that comes from another device, is taken as right for the picture that is there then. No notice does not prove that a picture is the same.
- **Repair image regions** shows the picture before and now, with the outlines of your regions, and both sizes in pixels. The picture before is a small copy.
- The plugin does not move regions to a new place. On a form or on ruled paper, a wrong place can look as right as the true one. **Open in the editor** takes you to the region, and you correct it there. The region is then right for the new picture.
- The button **Leave … as they are** says that the regions are right. The plugin does not ask again for this picture, also not on your other devices when `Image Annotation/index.json` is synced. A device that still has version 0.5.0 removes the answers from that file, so update all of them. Undo takes the answer back. It changes no note.
- If a region's shape or image was changed in its note since the list showed it, the plugin takes no answer for that region and says why. This includes text that you typed and that is not saved yet.
- To know this, the plugin keeps a small copy of each image with regions, about 5 KB, on this device only. The copies are not in your vault and are not synced. After the update, it reads each of these images once, with rests between them. In a large vault this takes many minutes, and until it ends a notice about a changed picture can take more than a minute and a half. Later it reads an image again only when its size or date changed. It reads a file that is saved often less often, but at once when you begin a shape on it.
- **Notice changed pictures** is a new setting. Turn it off to stop the reading and to delete the small copies, all that the plugin remembered of the pictures, and your answers in `index.json`. The setting goes with the plugin's settings when you sync them, and then the same happens on the other device.
- A photo from a phone can have a short film, or a second picture, behind the picture in its file. In a JPEG file, the plugin compares only the picture that you see. The end of the list names the images that the plugin cannot watch.
- While the list is in front, the notice about a changed picture waits until you close the list or go to another tab.
- Fixed: when an image file got another picture, a crop in an open note, and an open editor, showed the old picture until you opened them again. This is also right now when the file was deleted and came back.

The plugin cannot know about changes from before this version. It also does not read images above 300 MB or 250 million pixels, or above 40 MB or 50 million pixels on a phone.

Region notes keep their format. `Image Annotation/index.json` now also holds your answers: the `region_id`, the shape and a short code of the picture.

# 0.5.0

Find and repair regions that cannot be shown. Tested on the desktop and in phone emulation, on Obsidian 1.16.2.

- When a region cannot be shown any more, a notice says so, once. It waits until nothing changed for ten seconds. If the image was not there since Obsidian started, it waits until Obsidian was open for ten minutes, because a sync can be slow. If you rename the note or its folder in Obsidian, the notice does not come again. On the desktop, the status bar also shows how many regions broke since you last looked at the list.
- **Repair image regions** is a new command. It opens a list with the reason for each region and the start of what you wrote in it. You can also get there from the notice, from the crop in a region's note, and from the editor of the image.
- If an image was renamed, moved or deleted outside Obsidian, its regions are on one card. The plugin proposes images with the same name or the same size in bytes, and draws the outlines of your regions on them. One button repairs all regions on the card. You can also choose another image.
- For a shape that cannot be read, or that goes outside the image, the plugin proposes the shape you wrote without its fault, the shape the region had before, or the whole image.
- The list also finds region notes with no `region_id`, with no quotation marks around the image link, with properties that Obsidian cannot read, or with two versions left by a merge. It shows the lines it will change.
- A region note that lost all its properties is on the list too, if the plugin showed the region before. The plugin does not write them again. It names the command that opens Obsidian's File recovery.
- A repair is proposed only when every other property keeps its value. If the plugin cannot be sure of that, it proposes nothing, and you correct the note.
- **Repair those** repairs many regions in one step. It takes only what is certain: a `region_id` for a note with an image and a shape, quotation marks for a link that can name only one image, or a hidden name. It never takes an image for you, because two pictures can have the same name and the same size.
- If the image of a region is gone and another image has its name, the region no longer goes to that image without a word. The list shows it, and you decide. The plugin sees this only when the two files differ in size. When the sizes agree again, for example after a slow copy, the region comes back by itself.
- The list finds notes that start with a dot, such as ".5 mm", which version 0.3.0 could make, and gives them a name that Obsidian shows. Links to the old name do not change.
- **Undo** and **Redo** in the list, or Ctrl+Z, take a repair back and make it again, also after you close the list. This history ends when you restart Obsidian.
- Your text, comments and the order of the properties stay. If a property changed since the list showed it, the plugin does not touch that note and says why.
- Fixed: the plugin could change notes that are not region notes. If two notes had the same `region_id`, for example "eu" in notes about countries, the second got a new one. Now the plugin gives a new `region_id` only to a copy that has all of a region: a `region_id`, an image link and a shape it can read. If this changed notes of yours, look for a `region_id` that ends with "-" and four characters.
- Changed: the plugin takes a note for a region note only if it showed the note's region before, or if the note has two signs of a region. The signs are a `region_id`, a link to an image, a shape with numbers, and the crop block. Before, a `region_id` was enough.
- Fixed: a copy of a region note lost the comments and quotation marks in its properties when the plugin gave it its own `region_id`.
- Fixed: if a copy came while the original could not be read, the copy took the original's `region_id`.
- Changed for Obsidian's plugin review: how the editor stops Obsidian's swipes on the image, and three smaller places in the code. They work as before.

Region notes keep their format. `Image Annotation/index.json` now also holds the size of each image with regions, the image link of each region, and the last shape, image and `region_id` of regions that cannot be shown. It holds no other property and no text of yours. If that file is deleted or damaged, the plugin makes it again from the notes, but it does not know then what broken notes held before.

# 0.4.0

Undo in the image editor. Tested on the desktop and in phone emulation, on Obsidian 1.16.2.

- **Undo** and **Redo** buttons take back a drawing, move, new shape, redraw, new name, duplicate or delete, and make it again. The keys are Ctrl+Z, and Ctrl+Shift+Z or Ctrl+Y. On a Mac, use Cmd.
- The line below the image says what was undone. When a phone on its side has no room for that line, a notice says it.
- Undo of a delete brings back the region's note at the same path, with the same text. Links and embeds to it work again. This works even if the trash was emptied, or if Obsidian deletes files permanently. The note keeps its modified date. On Linux it gets a new created date. On Windows and macOS the created date is not tested.
- If you renamed or moved the image, or a file the note links to, after the delete, undo changes those links to the new path. If the image is gone, the note comes back and a message says that its image is missing.
- Undo of a new name renames the note, and links follow. Undo of a shape changes only the shape, so text you wrote in the note stays.
- If the note was changed somewhere else, or another note has its place, undo changes nothing and says why.
- In a name field, Ctrl+Z undoes typing. While you draw a polygon, it takes back the last point.
- Each editor tab undoes its own changes, up to 100 for each image. The history ends when you close the tab.
- Delete no longer asks first when the note goes to the trash. It still asks when Obsidian is set to delete files permanently.
- Fixed: a move or a new shape removed comments and quotation marks from the note's properties. Now only the shape changes.
- Fixed: text typed in a region's note in the last two seconds before a delete was missing from the trash.
- Fixed: a large region could cover a small one, so you could not select the small one in the image. The smallest region is now always on top.
- Fixed: a name that starts with a dot, such as ".5 mm", made a note that Obsidian does not show, and the region left the editor. The editor now offers "0.5 mm" and saves it only when you press Enter again. It does the same for characters and names that some systems do not allow. If you used such a name before, look for a file that starts with a dot in your region folder, and rename it outside Obsidian.
- Fixed: when you renamed or moved an image that was open in the editor, the editor lost its regions. It now stays with the image.
- Fixed: a region that changed while its image was missing did not come back with the image.
- Fixed: a half-typed name was saved when another region changed. It now stays in its field until you press Enter, leave the field, or press Esc.
- Fixed: if Obsidian could not move the note to the trash, the region left the editor but its note stayed. The region now stays too.
- Fixed: **Open source note** showed when the image had no source note.
- Fixed: a second finger on a button did not stop a change that the first finger had begun.

Region notes keep their format.

# 0.3.0

Mark images with a finger: draw in any direction, pinch to zoom, pan, and use larger handles. Tested in phone emulation, on Obsidian 1.16.2.

- A drag on the image draws in any direction. Before, a sideways or diagonal drag opened an Obsidian sidebar. Swipes outside the image still open the sidebars.
- Two fingers zoom, from 100% to 400%, and move the image. If the second finger lands while you draw or move something, that change is undone and no shape is left. With the select tool, one finger moves a zoomed image.
- The visible handles grow from 12 to 16 pixels, and a finger can take one from up to 22 pixels outside the shape. Inside a small shape the reach is shorter, so its middle still moves it. The handle moves by the distance the finger moves, so the finger does not have to cover the corner.
- To name a shape, use the field at the top of the editor, above the on-screen keyboard, with **Save** and **Discard**. A polygon has **Finish** and **Discard**, and closes when you tap its first point.
- A pen draws as a finger does. While the pen is down, a hand on the editor does nothing, and that includes its buttons.
- On a phone, **Annotate image** is near the top of the image's menu, and the editor stays above the navigation bar.
- Fixed: after you wrote in a region's note, **Insert in <note>** put the region inside its own note. It now uses the last note you were in that is not a region note.
- Fixed: **Insert in <note>** said "Inserted" when the note was in reading view, but the file did not change. There, the region now goes at the end of the note. The message appears only after the file holds the region.
- Fixed: F2 in the editor opened Obsidian's rename for the last open note. It now renames the selected region.
- Fixed: Esc moved the focus into a note, where the next Delete removed text. Esc now stays in the editor. After you save or discard a shape, the tool keys work at once.
- Fixed: Obsidian's edit button covered the button that opens a crop in the editor. That button is now at the top left of the crop, and on phones it is always visible.

Apart from these fixes, the mouse, trackpad and keyboard work as before. Region notes do not change.

# 0.2.0

A region is now a note. This release changes how annotations are stored, and **does not convert 0.1 data**.

- Each region is one note, named with its title, in the region folder (`Regions` by default, set in the plugin settings). Its properties hold `image`, `source`, `shape` and `region_id`. Its body starts with a crop block; write about the region below it.
- Put a region into writing with Obsidian's own embed, `![[Eyes]]`. Renaming the note renames the region, and links follow. Backlinks show where a region is used.
- The editor is a tab. **Open note** opens the region note beside the image. The selected region shows its text, the notes it is used in, **Insert in <note>** (at the cursor of the note you last wrote in) and **Insert in…** (at the end of a note you choose). A region can be dragged from the list into a note, and **Duplicate** makes a second note for the same part of the image.
- Drawing: icon tools with shortcuts (V, R, P), a name field beside the new shape, handles to reshape a selected region, and a polygon that finishes on its first point, a double-click, or Enter.
- The `source` property is found for you: from the note you opened the image in, another region of the image, the snapshot's name, or the one note that embeds the image. When several notes embed it, you choose.
- Web snapshots are named `<source note> - image - d857.jpg`. The same picture from two notes is saved once.
- Requires Obsidian 1.13.0, for the settings search.

Removed: caption files, attachments, the preview block, and the **Attach an image region to this paragraph** and **Remove unavailable references** commands. Before its first write, 0.2 copies the old index to `Image Annotation/index-0.1.json`. Old caption files stay in the vault as ordinary notes; old preview blocks show as plain code blocks.

# 0.1.5

- Write into a note one way, however it is open. Inserting a reference into an open note used to replace everything from the insertion point to the end of the note in one editor edit; it now replaces only the inserted lines, the same minimal edit every other note change already made. The three note writes share one implementation, with tests against a fake editor.
- The reference block's shape (the fence, the id, the mode, four lines) is declared in one module and every reader and writer asks it.
- Two writers could both create the plugin folder from a cold vault and one would fail; folder creation now tolerates losing that race, as the snapshot writer already did.
- Internal: media cleanup takes the store's frozen path snapshot as a named type rather than testing whether an array is frozen; the index path is exported from the store rather than repeated in the plugin; the image-extension test and the HTML image pattern are written once; three unused exports removed.

No change to `Image Annotation/index.json`, captions or settings.

# 0.1.4

- Refuse unsupported Markdown blocks before attaching an image region to prose. Preserve valid paragraphs after display math.
- Refresh previews when missing captions, images or the annotation index return.
- Scan notes once during media cleanup, then recheck changed documents and open editors. Protect encoded image references and references added during cleanup.
- Use targeted connection and image indexes. Preserve overlapping-region order after edits and attachment order after renames.
- Yield during large index validation, serialization and folder renames. Keep atomic external-edit conflict checks and the existing storage format.

The index still uses a single JSON file. Very large indexes retain synchronous parsing and full-file write costs. Synthetic scaling checks do not establish mobile or device-specific performance.
