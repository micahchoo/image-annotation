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
