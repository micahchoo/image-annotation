import { App, ButtonComponent, type Editor, loadPdfJs, ItemView, MarkdownRenderChild, MarkdownView, Menu, Modal, Notice, Platform, Plugin, TFile, type WorkspaceLeaf } from 'obsidian';
import type { BrokenRegion, Draft, ImageRef, Region } from './types';
import { INDEX_PATH, ROOT, RegionStore } from './store';
import { appendEmbed, bodyOf, CROP_LANGUAGE, embedInsertion, linkTarget, titleOf } from './region-note';
import { renderCrop, type CropHost } from './crop-block';
import { fileIn, holdsPicture, inFile, isPdf, pageIn, pageOfLink, pagePath, sayName, sayPath, sayTitle } from './page-paths';
import { PdfPages, type PdfJs } from './pdf-pages';
import { PageModal, pageInFront, PdfButtons } from './pdf-view';
import { pageReader, readPicture } from './picture-read';
import { articleImages, ImageCandidate, imageSize, isImage, prepareImage } from './media';
import { scanMediaCleanup, trashUnusedMedia, type MediaCleanupOptions } from './media-cleanup';
import { EDITOR_VIEW, ImageEditorView, type EditorState } from './editor-view';
import { DEFAULT_SETTINGS, keepFoldersFresh, SettingsTab, type Settings } from './settings';
import { ensureFolder } from './folders';
import { createWhole } from './whole-file';
import { changeNote, outsideSeen, saveOpen, seenText } from './open-notes';
import { freeFileName, publicAddress, shortName } from './note-names';
import { NumberedModal, type Numbered } from './numbered-modal';
import { readWords } from './legend-words';
import { RegionHistory } from './history';
import { BrokenWatch } from './broken-watch';
import { REPAIR_VIEW, RepairView } from './repair-view';
import { BROWSE_VIEW, BrowseView } from './browse-view';
import { COMPARE_VIEW, CompareView } from './compare-view';
import { shownIn, type Chosen } from './compare-list';
import { cropOf, DeviceCutter } from './region-cutter';
import { RegionCrops, type ImageFiles } from './region-crops';
import { RegionPicker } from './region-picker';
import { vaultImages } from './vault-images';
import { counted } from './repairs';
import { answersIn, Pictures, type Answers, type PictureChange } from './pictures';
import { DeviceShelf } from './picture-shelf';
import { Drafts } from './drafts';
import { followKey, onePress } from './one-press';
import { OnePressPicker } from './one-press-picker';

/** A copy of a pre-0.2 index, kept once before the first cache write replaces it. Its regions had no notes. */
const OLD_INDEX=`${ROOT}/index-0.1.json`;

const message=(error:unknown)=>error instanceof Error?error.message:String(error);
const nameOf=(path:string)=>sayName(path).replace(/\.md$/,'');
/** Bytes of a PDF that a phone opens. Its PDF view has all of it in the memory too. */
const PHONE_PDF=100e6;
/** The longest side of a crop of a page in a note, in pixels. */
const CROP=1600;
class Picker<T> extends OnePressPicker<T> {
 constructor(app:App,private items:T[],private label:(item:T)=>string,private choose:(item:T)=>void,placeholder:string){super(app);this.setPlaceholder(placeholder);}
 getItems(){return this.items;}
 getItemText(item:T){return this.label(item);}
 onChooseItem(item:T){this.close();window.setTimeout(()=>this.choose(item),0);}
}

export default class ImageAnnotationPlugin extends Plugin implements CropHost {
 store!:RegionStore;
 settings:Settings={...DEFAULT_SETTINGS};
 /** The repairs made since Obsidian started. It is not the tab's own, so a closed tab does not take the way back with it. */
 repairs!:RegionHistory;
 watch!:BrokenWatch;
 /** What was begun in an editor and not saved, on this device. */
 drafts!:Drafts;
 /** What this device knows of the pictures under the regions. Undefined when the owner turned it off. */
 pictures?:Pictures;
 /** On and off, one after the other: what is turned off removes what is kept, and must not remove it from the next. */
 private watching:Promise<void>=Promise.resolve();
 private signs={broken:0,pictures:0};
 private sign!:HTMLElement;
 /** False until the notes are read. Until then nothing can be said about what is broken. */
 isReady=false;
 private imagesTimer:number|undefined;
 /** The notes the owner was last in, latest first: Insert puts a region in the first that is not itself a region. */
 private recentNotes:WorkspaceLeaf[]=[];
 private detailsTimer:number|undefined;
 /** Crop blocks on screen, by the region note they draw, so a changed note redraws its crops. */
 private crops=new Map<string,Set<()=>void>>();
 private modals=new Set<Modal>();
 private imageMenus=new WeakMap<Menu,ImageCandidate>();
 private sizes=new Map<string,Promise<{width:number;height:number}>>();
 /** Draws pages of PDFs. */
 readonly pages=new PdfPages({
  find:path=>{const file=this.app.vault.getAbstractFileByPath(path);return file instanceof TFile?{stamp:`${file.stat.size} ${file.stat.mtime}`,url:this.app.vault.getResourcePath(file),bytes:file.stat.size}:undefined;},
  load:()=>loadPdfJs() as Promise<PdfJs>,open:Platform.isMobile?1:2,most:Platform.isMobile?PHONE_PDF:Infinity,
 });
 private readPage=pageReader(()=>this.pages);
 readonly images:ImageFiles=vaultImages(this.app,()=>this.pages,path=>this.imageSize(path));
 private indexTimer:number|undefined;
 private index?:{text:string;answers:Answers;isOld:boolean};
 async onload(){
  await this.readSettings();
  this.store=new RegionStore(this.app,()=>this.settings.regionFolder);
  const drafts=new DeviceShelf(this.app,'drafts-',['drafts']);this.drafts=new Drafts(drafts,gone=>this.tellDropped(gone));this.register(()=>void this.drafts.settled().then(()=>drafts.close()));
  this.repairs=new RegionHistory(this.store,path=>this.linkingNotes(path).length);
  const follow=(win:Window)=>this.registerDomEvent(win,'keydown',followKey,{capture:true});
  // Windows that are open already, when the plugin is turned on or updated, are not reported again.
  const windows=new Set([window]);this.app.workspace.iterateAllLeaves(({view})=>{const win=view.containerEl.ownerDocument.defaultView;if(win)windows.add(win);});windows.forEach(follow);
  this.registerEvent(this.app.workspace.on('window-open',(_leaf,win)=>follow(win)));
  this.sign=this.addStatusBarItem();onePress(this.sign);this.sign.addClass('mod-clickable');this.sign.hide();this.registerDomEvent(this.sign,'click',()=>this.openRepair());
  this.watch=new BrokenWatch(this.app,this.store,fresh=>this.tellBroken(fresh),unseen=>this.showSigns({broken:unseen}));
  this.registerView(REPAIR_VIEW,leaf=>new RepairView(leaf,this));
  this.registerView(BROWSE_VIEW,leaf=>new BrowseView(leaf,this));
  this.registerView(COMPARE_VIEW,leaf=>new CompareView(leaf,this));
  this.addCommand({id:'repair-regions',name:'Repair image regions',callback:()=>this.openRepair()});
  const settingsTab=new SettingsTab(this.app,this);this.addSettingTab(settingsTab);
  keepFoldersFresh(this.app,settingsTab,ref=>this.registerEvent(ref));
  this.registerView(EDITOR_VIEW,leaf=>new ImageEditorView(leaf,this));
  this.registerEvent(this.app.workspace.on('active-leaf-change',leaf=>{if(leaf?.view instanceof MarkdownView){this.recentNotes=[leaf,...this.recentNotes.filter(other=>other!==leaf)].slice(0,20);this.detailsChanged();}}));
  this.addCommand({id:'annotate-image',name:'Annotate an image',callback:()=>this.chooseImage()});
  this.addCommand({id:'mark-pdf-page',name:'Mark a page of a PDF',callback:()=>this.choosePage()});
  const buttons=new PdfButtons(this.app.workspace,view=>this.run(()=>this.openPageInFront(view)));this.register(()=>buttons.end());
  this.app.workspace.onLayoutReady(()=>buttons.look());this.registerEvent(this.app.workspace.on('layout-change',()=>buttons.look()));this.registerEvent(this.app.workspace.on('active-leaf-change',()=>buttons.look()));
  this.addCommand({id:'browse-regions',name:'Browse image regions',callback:()=>this.run(()=>this.browse())});
  this.addCommand({id:'insert-region',name:'Insert image region',editorCallback:(editor,view)=>{
   const regions=this.store.allRegions();if(!regions.length){new Notice('There are no regions yet. Annotate an image first.');return;}
   this.chooseRegion('Choose a region to insert',[],r=>this.placeEmbed(editor,this.embedText(r,view.file?.path)));
  }});
  this.addCommand({id:'compare-regions',name:'Compare image regions',callback:()=>this.run(()=>this.compareHere())});
  this.addCommand({id:'numbered-picture',name:'Make a numbered picture',callback:()=>this.numberedHere()});
  this.addCommand({id:'clean-unused-snapshots',name:'Clean up unused image snapshots',callback:()=>this.run(()=>this.reviewUnusedMedia())});
  this.addRibbonIcon('scan','Annotate an image',()=>this.chooseImage());
  this.registerEvent(this.app.workspace.on('file-menu',(menu,file)=>{
   if(file instanceof TFile&&isImage(file.path))this.addImageMenuItem(menu,{value:file.path,label:file.basename});
   if(file instanceof TFile&&isPdf(file.path))menu.addItem(item=>{item.setTitle('Mark a page of this PDF').setIcon('scan').onClick(()=>this.run(()=>this.openImage({value:this.pageSeen(file)??file.path,label:file.name})));if(Platform.isPhone)item.setSection('image');});
   if(file instanceof TFile&&file.extension==='md'&&this.isReady&&shownIn(this.app,this.store,file).length>1)menu.addItem(item=>item.setTitle('Compare its image regions').setIcon('columns-2').onClick(()=>this.run(()=>this.compare({regions:[],note:file.path}))));
  }));
  this.registerDomEvent(this.app.workspace.containerEl.ownerDocument,'contextmenu',(event:MouseEvent)=>{
   const element=event.target;
   if(!(element instanceof HTMLImageElement)||!element.closest('.markdown-preview-view, .markdown-source-view'))return;
   const article=this.app.workspace.getActiveFile();
   const raw=element.closest('.internal-embed')?.getAttribute('src')??element.getAttribute('src')??'';
   let value=raw;
   if(!/^https?:\/\//i.test(value)){
    const local=this.app.vault.getFiles().find(f=>isImage(f.path)&&this.app.vault.getResourcePath(f).split('?')[0]===element.src.split('?')[0]);
    if(local)value=local.path;
   }
   if(!value)return;
   // Obsidian's image handler uses the same event menu. Do not open a second menu.
   this.addImageMenuItem(Menu.forEvent(event),{value,label:element.alt||'Image',articlePath:article?.path});
  });
  this.registerMarkdownCodeBlockProcessor(CROP_LANGUAGE,(_source,el,ctx)=>{
   const child=new MarkdownRenderChild(el);ctx.addChild(child);onePress(el);
   let isGone=false,free:(()=>void)|undefined;
   const path=ctx.sourcePath,draw=()=>this.run(async()=>{const next=await renderCrop(this,path,el,()=>!isGone);free?.();free=next;if(isGone)free?.();});
   if(!this.crops.has(path))this.crops.set(path,new Set());
   this.crops.get(path)!.add(draw);
   child.register(()=>{isGone=true;free?.();const set=this.crops.get(path);set?.delete(draw);if(!set?.size)this.crops.delete(path);});
   draw();
  });
  // The metadata cache holds every note's properties only once the layout is ready.
  this.app.workspace.onLayoutReady(()=>this.run(async()=>{
   const index=this.app.vault.getAbstractFileByPath(INDEX_PATH);
   const known=index instanceof TFile?await this.app.vault.read(index):undefined;
   await this.store.load(known);this.isReady=true;this.regionsChanged();
   // Any note can change what a region row shows: its own text, or a new embed of it elsewhere.
   this.registerEvent(this.app.metadataCache.on('changed',file=>this.run(async()=>{if(await this.store.noteChanged(file))this.regionsChanged(file.path);else this.detailsChanged();})));
   // An image that comes back, or a link that now leads elsewhere, changes no note, so nothing above tells.
   this.registerEvent(this.app.metadataCache.on('resolve',file=>this.run(async()=>{if(await this.store.linksResolved(file))this.regionsChanged(file.path);})));
   this.registerEvent(this.app.vault.on('create',file=>{if(holdsPicture(file.path)){this.pictureWritten(file.path);this.imagesChanged(file.path);this.redrawList();}}));
   // News that came while the list was in front.
   this.registerEvent(this.app.workspace.on('active-leaf-change',()=>this.pictures?.news()));
   this.registerEvent(this.app.workspace.on('layout-change',()=>this.pictures?.news()));
   this.registerEvent(this.app.vault.on('modify',file=>this.run(async()=>{
    if(file.path===INDEX_PATH&&file instanceof TFile&&this.pictures){const text=await this.app.vault.read(file);this.pictures?.heard(this.known(text).answers);return;}
    if(!holdsPicture(file.path))return;
    this.pictures?.changed();this.pictureWritten(file.path);
    if(await this.store.imageChanged(file.path)){this.regionsChanged();return;}if(this.store.usesImage(file.path))this.indexChanged();this.redrawList();
   })));
   this.registerEvent(this.app.vault.on('delete',file=>{if(file instanceof TFile&&holdsPicture(file.path)){this.store.imageRemoved(file);this.imagesChanged(file.path);this.redrawList();}if(this.store.noteRemoved(file.path))this.regionsChanged(file.path);}));
   this.registerEvent(this.app.vault.on('rename',(file,oldPath)=>this.run(async()=>{if(!(file instanceof TFile))return;this.watch.renamed(oldPath,file.path);this.pictures?.renamed(oldPath,file.path);this.drafts.renamed(oldPath,file.path);if(holdsPicture(oldPath)||holdsPicture(file.path))this.redrawList();const used=this.store.fileRenamed(oldPath,file.path);if(await this.store.noteRenamed(file,oldPath)||used)this.regionsChanged(used?undefined:file.path);
    // Regions were waiting for this name. A tab that shows the image under its old name has none of them yet.
    if(!used&&holdsPicture(file.path))this.imagesChanged(file.path);})));
   // Each is work of its own, with a rest before it. The disk is slow to list a large folder, so that comes last.
   const rest=()=>new Promise(done=>window.setTimeout(done));
   await rest();await this.watchPictures(known??'');await rest();
   if(await this.store.findHidden().catch(()=>false))this.regionsChanged();
  }));
  this.register(()=>{window.clearTimeout(this.indexTimer);window.clearTimeout(this.imagesTimer);this.watch.stop();this.pictures?.stop();this.pages.end();});
 }
 onunload(){for(const modal of this.modals)modal.close();this.modals.clear();this.crops.clear();window.clearTimeout(this.detailsTimer);}
 private addImageMenuItem(menu:Menu,candidate:ImageCandidate){
  const previous=this.imageMenus.get(menu);
  if(!previous||candidate.articlePath)this.imageMenus.set(menu,candidate);
  if(previous)return;
  menu.addItem(item=>{
   item.setTitle('Annotate image').setIcon('scan').onClick(()=>this.run(()=>this.openImage(this.imageMenus.get(menu)!)));
   // A phone shows the menu as a sheet, with later sections below the edge of the screen.
   if(Platform.isPhone)item.setSection('image');
  });
  if(this.isReady&&this.store.regionsForImage(candidate.value).length)menu.addItem(item=>{
   item.setTitle('Make a numbered picture').setIcon('list-ordered').onClick(()=>this.numberedPicture(candidate.value));
   if(Platform.isPhone)item.setSection('image');
  });
 }
 /** An image came or went. No note changed, so the crops, the editors and the lists do not know yet. Many at once are one redraw. */
 private imagesChanged(path:string){
  this.watch.changed();
  if(!this.store.usesImage(path))return;
  window.clearTimeout(this.imagesTimer);this.imagesTimer=window.setTimeout(()=>this.regionsChanged(),200);
 }
 /** Says once that regions broke, with the way to the list. */
 private tellBroken(fresh:BrokenRegion[]){
  const names=new Set(fresh.map(({fault,imagePath,found})=>fault==='image'&&!(imagePath&&this.resourceUrl(imagePath))?sayPath(imagePath??linkTarget(found??'')):'')),count=counted(fresh.length,'region'),[name]=names;
  const notice=new Notice(createFragment(part=>{
   part.createDiv({text:`${count} cannot be shown${names.size===1&&name?`: the image “${name}” is not in this vault`:''}. What you wrote is still in the ${fresh.length===1?'note':'notes'}.`});
   part.createEl('button',{text:'Repair…',cls:'ia-notice-button'}).addEventListener('click',()=>{notice.hide();this.openRepair(fresh.length===1?fresh[0].notePath:undefined);});
  }),15000);
 }
 private async readSettings(){this.settings={...DEFAULT_SETTINGS,...(await this.loadData() as Partial<Settings>|null)};}
 /** A sync brought the settings of another device. */
 onExternalSettingsChange(){this.run(async()=>{await this.readSettings();await this.watchPictures();});}
 /** Begins to watch the pictures, or stops and removes what is remembered of them, as the setting says. `known` is the text of the index, when it was read just now. */
 watchPictures(known?:string){return this.watching=this.watching.catch(()=>undefined).then(()=>this.followSetting(known));}
 private async followSetting(known?:string){
  if(!this.isReady||(this.settings.watchPictures&&this.pictures))return;
  // Also without a watch: the setting can be turned off on another device while Obsidian is closed here.
  if(!this.settings.watchPictures){const {pictures}=this;this.pictures=undefined;await(pictures?pictures.forget():new DeviceShelf(this.app).destroy());if(pictures){this.showSigns({pictures:0});this.redraw();}this.indexChanged();return;}
  const index=this.app.vault.getAbstractFileByPath(INDEX_PATH),pictures=new Pictures(this.app,this.store,new DeviceShelf(this.app),{tell:fresh=>this.tellPictures(fresh),canTell:()=>!this.app.workspace.getActiveViewOfType(RepairView),changed:()=>{this.showSigns({pictures:pictures.unseen()});this.redraw();this.indexChanged();},read:(app,file,path)=>(pageIn(path)?this.readPage:readPicture)(app,file,path)});
  this.pictures=pictures;
  // Without a place to keep it, such as in a private window, everything else still works.
  try{await pictures.start(answersIn(known??(index instanceof TFile?await this.app.vault.read(index):undefined)));}catch{pictures.stop();if(this.pictures===pictures)this.pictures=undefined;new Notice('This device cannot store small copies, so changed pictures are not noticed.',8000);return;}
  this.showSigns({pictures:pictures.unseen()});
  for(const editor of this.editors())if(editor.imagePath)void pictures.look(editor.imagePath);
 }
 /** Says once that pictures changed under their regions, with the way to the list. */
 private tellPictures(fresh:PictureChange[]){
  const names=[...new Set(fresh.map(({path})=>path))],regions=fresh.flatMap(({regions})=>regions);
  this.showSigns({pictures:this.pictures!.unseen()});
  const notice=new Notice(createFragment(part=>{
   part.createDiv({text:`${names.length===1?fresh[0].from?`“${nameOf(names[0])}” is another picture than “${nameOf(fresh[0].from)}”`:`The picture “${nameOf(names[0])}” changed`:fresh.some(({from})=>from)?`${names.length} images hold other pictures than before`:`${names.length} pictures changed`}. ${counted(regions.length,'region')} on ${names.length===1?'it':'them'} can be on ${regions.length===1?'the wrong part':'the wrong parts'} now.`});
   part.createEl('button',{text:'Look…',cls:'ia-notice-button'}).addEventListener('click',()=>{notice.hide();this.openRepair(names.length===1?regions[0].region.notePath:undefined);});
  }),15000);
 }
 /** The status bar says what the owner did not look at yet. */
 private showSigns(next:Partial<{broken:number;pictures:number}>){
  Object.assign(this.signs,next);const {broken,pictures}=this.signs;
  this.sign.toggle(broken+pictures>0);this.sign.setText([broken?`${counted(broken,'region')} to repair`:'',pictures?`${counted(pictures,'picture')} to check`:''].filter(Boolean).join(' · '));
 }
 /** The owner has the list on the screen. */
 listSeen(){this.watch.looked();this.pictures?.looked();this.showSigns({pictures:0});}
 /** A file holds another picture, or other pages. What shows it on the screen still shows the old one. */
 private pictureWritten(path:string){
  for(const picture of this.store.picturesIn(path))for(const {notePath} of this.store.regionsForImage(picture))for(const draw of this.crops.get(notePath)??[])draw();
  for(const editor of this.editors())if(editor.imagePath!==undefined&&fileIn(editor.imagePath)===path)this.run(()=>editor.reload());
 }
 pictureWord(notePath:string){return this.pictures?.wordOn(notePath);}
 /** Opens the list of regions to repair, at one note's card when a path is given. */
 openRepair(notePath?:string){this.run(async()=>{
  const leaf=this.app.workspace.getLeavesOfType(REPAIR_VIEW)[0]??this.app.workspace.getLeaf('tab');
  await leaf.setViewState({type:REPAIR_VIEW,active:true});await this.app.workspace.revealLeaf(leaf);
  if(!(leaf.view instanceof RepairView))return;
  if(notePath)leaf.view.show(notePath);else leaf.view.focusList();
 });}
 /** The regions of a missing image were led to another. A tab that was on the old one goes with them. */
 imageReplaced(oldPath:string,path:string){if(this.resourceUrl(oldPath))return;this.drafts.renamed(oldPath,path);for(const editor of this.editors())editor.follow(oldPath,path);}
 /**
  * Whether Obsidian has this key, without a modifier or with Shift, for a command: the owner's own hotkey, or one of
  * another plugin. Obsidian does not declare its list. When it cannot be read, no key counts as taken.
  */
 isHotkey(event:KeyboardEvent){
  const keys=(this.app as unknown as {hotkeyManager?:{bake?():void;bakedHotkeys?:Array<{modifiers:string|null;key:string|null}>}}).hotkeyManager;keys?.bake?.();
  const held=event.shiftKey?'Shift':'',names=[event.key.toLowerCase(),event.code.replace(/^Key|^Digit/,'').toLowerCase()];
  return !!keys?.bakedHotkeys?.some(({modifiers,key})=>modifiers===held&&!!key&&names.includes(key.toLowerCase()));
 }
 /** Runs an action whose failure the owner sees, and which the caller can do without. */
 async attempt<T>(action:()=>Promise<T>):Promise<T|undefined>{try{return await action();}catch(error){new Notice(`Image Annotation: ${message(error)}`,8000);return undefined;}}
 run(action:()=>Promise<unknown>){void action().catch(e=>new Notice(`Image Annotation: ${message(e)}`,8000));}
 private editors(){return this.app.workspace.getLeavesOfType(EDITOR_VIEW).map(leaf=>leaf.view).filter((view):view is ImageEditorView=>view instanceof ImageEditorView);}
 /** Redraws the crops of one region note, or of all when no path is given, the open editors, and the index. */
 regionsChanged(path?:string){
  this.redraw(path);this.watch.changed();this.pictures?.changed();this.indexChanged();
 }
 private redraw(path?:string){
  for(const [notePath,draws] of this.crops)if(!path||notePath===path)for(const draw of draws)draw();
  for(const editor of this.editors())editor.refresh();
  this.redrawList();
 }
 /** The list of regions to repair, the wall of all regions, and the comparisons. */
 private redrawList(){for(const type of [REPAIR_VIEW,BROWSE_VIEW,COMPARE_VIEW])for(const {view} of this.app.workspace.getLeavesOfType(type))if(view instanceof RepairView||view instanceof BrowseView||view instanceof CompareView)view.refresh();}
 private tellDropped(gone:ReadonlyArray<{path:string;draft:Draft}>){
  const what=gone.map(({path,draft:{name,rename}})=>`${name??rename?.name?`“${name??rename?.name}” on `:''}“${nameOf(path)}”`).join(', ');
  new Notice(`This device keeps the last 100 things that you began and did not save. The oldest ended now: ${what}.`,10000);
 }
 private indexChanged(){window.clearTimeout(this.indexTimer);this.indexTimer=window.setTimeout(()=>this.run(()=>this.writeIndex()),500);}
 /** What an index says. The last one is not parsed twice: this device wrote it, or heard of it. A large one takes long. */
 private known(text:string){return this.index?.text===text?this.index:this.index={text,answers:answersIn(text),isOld:isOldIndex(text)};}
 /** `index.json` is a cache for Image Graph. The region notes are the record; this file only mirrors them. */
 private async writeIndex(){
  const file=this.app.vault.getAbstractFileByPath(INDEX_PATH),current=file instanceof TFile?await this.app.vault.read(file):undefined;
  const isNews=current!==undefined&&this.index?.text!==current,last=current===undefined?undefined:this.known(current);
  // To parse one index and to make the next are two pieces of work, with a rest between them.
  if(isNews)await new Promise(done=>window.setTimeout(done));
  // Off keeps nothing of this feature, also not the answers.
  const held=this.settings.watchPictures?last?.answers??{}:{},answers=this.pictures?.answersFor(held)??held,text=this.store.indexText(answers);
  if(!(file instanceof TFile)){
   if(!this.store.allRegions().length)return;
   await ensureFolder(this.app,ROOT);await this.app.vault.create(INDEX_PATH,text);return;
  }
  if(current===text)return;
  if(last!.isOld&&!this.app.vault.getAbstractFileByPath(OLD_INDEX))await this.app.vault.copy(file,OLD_INDEX);
  this.index={text,answers,isOld:false};await this.app.vault.modify(file,text);
 }
 /** The selected row reads the note's text and backlinks; redraw it soon after any note changes. */
 detailsChanged(){
  window.clearTimeout(this.detailsTimer);
  this.detailsTimer=window.setTimeout(()=>{for(const editor of this.editors())editor.refreshDetails();this.redrawList();},200);
 }
 track(modal:Modal){this.modals.add(modal);modal.open();}
 untrack(modal:Modal){this.modals.delete(modal);}
 regionAt(notePath:string){return this.store.regionAt(notePath);}
 /** The address of an image, or one that stands for a page of a PDF. It is another one when the file was written again. Empty when the file is not in the vault. */
 resourceUrl(path:string){const file=this.app.vault.getAbstractFileByPath(fileIn(path));return file instanceof TFile?inFile(path,this.app.vault.getResourcePath(file)):'';}
 imageSize(path:string){
  const url=this.resourceUrl(path);let size=this.sizes.get(url);
  if(!size){size=pageIn(path)?this.pages.size(path):imageSize(url);this.sizes.set(url,size);size.catch(()=>this.sizes.delete(url));}
  return size;
 }
 async pageCrop({source:{path},geometry}:Region,isWanted:()=>boolean){return cropOf({size:await this.imageSize(path),draw:cut=>this.pages.draw(path,cut,isWanted)},geometry,CROP);}
 /** Opens the editor on a region's image with the region selected. Image Graph calls this. */
 openRegion(id:string){this.run(async()=>{
  const region=this.store.getRegion(id);if(!region){new Notice('This region could not be found. Its note may have been deleted.');return;}
  const url=this.resourceUrl(region.source.path);if(!url){this.openRepair(region.notePath);return;}
  const editor=await this.showEditor({...region.source,selectedId:id});
  // Who comes from a small crop wants to see it large.
  editor?.lookAt(id);
 });}
 async openArticle(source:ImageRef){await this.app.workspace.openLinkText(source.articlePath??source.path,'',true);}
 /** Whether an editor tab shows this image. */
 hasEditor(path:string){return this.editors().some(({imagePath})=>imagePath===path);}
 /** Opens the image in an editor tab, or brings its open tab forward. Gives that editor. */
 async showEditor(state:EditorState):Promise<ImageEditorView|undefined>{
  if(!this.resourceUrl(state.path)){new Notice('The source image is missing. Restore it to its recorded vault path.');return undefined;}
  const open=this.app.workspace.getLeavesOfType(EDITOR_VIEW).find(leaf=>leaf.view instanceof ImageEditorView&&leaf.view.imagePath===state.path);
  const leaf=open??this.app.workspace.getLeaf('tab');
  // In front now, and not when the image is read: that can take seconds, and by then a person can draw or type in another tab.
  await this.app.workspace.revealLeaf(leaf);this.app.workspace.setActiveLeaf(leaf,{focus:true});
  await leaf.setViewState({type:EDITOR_VIEW,state:{...state}});
  return leaf.view instanceof ImageEditorView?leaf.view:undefined;
 }
 /**
  * The open note Insert writes into. A region's own note is passed over: writing about a region
  * makes its note the latest one, and an insert there would put the region inside itself.
  */
 private insertView():MarkdownView|undefined{
  const open=new Set(this.app.workspace.getLeavesOfType('markdown'));
  return this.recentNotes.filter(leaf=>open.has(leaf)).map(leaf=>leaf.view).find((view):view is MarkdownView=>view instanceof MarkdownView&&!!view.file&&!this.store.regionAt(view.file.path));
 }
 /** The name of the note Insert would write into, while that note is still open. */
 insertTarget(){return this.insertView()?.file?.basename;}
 /**
  * Puts a region's embed at the cursor of the note the owner was last in. A note in reading view
  * has no cursor, and Obsidian does not save what its hidden editor is given, so there the embed
  * goes at the end of the file. So it does when the tab shows another note by then. Says so only once the file holds it.
  */
 async insertRegion(region:Region){
  const view=this.insertView();
  if(!view?.file)throw new Error('Open the note you want to insert into, then try again.');
  const file=view.file,embed=this.embedText(region,file.path);
  if(view.getMode()==='preview'){await this.addAtEnd(region,file);return;}
  await outsideSeen(this.app,file);
  // The owner can have gone on meanwhile: then this tab shows another note, or none.
  const isThere=()=>view.file===file&&view.getMode()==='source';
  if(!isThere()){await this.addAtEnd(region,file);return;}
  const count=(text:string)=>text.split(embed).length,before=count(view.editor.getValue());
  this.placeEmbed(view.editor,embed);await saveOpen(this.app,file);
  const isIn=count(await this.app.vault.read(file))>before;
  // The tab was on its way to another note, and its editor was emptied with the embed in it.
  if(!isIn&&!isThere()){await this.addAtEnd(region,file);return;}
  if(!isIn)throw new Error(`“${region.title}” is not in ${file.basename} yet, because Obsidian did not save the note.`);
  new Notice(`Inserted “${region.title}” into ${file.basename}.`);
 }
 /** Asks for a note, most recently edited first, and adds the region's embed at its end. */
 insertRegionElsewhere(region:Region){
  const notes=this.app.vault.getMarkdownFiles().filter(file=>file.path!==region.notePath).sort((a,b)=>b.stat.mtime-a.stat.mtime);
  new Picker(this.app,notes,file=>file.path.replace(/\.md$/,''),file=>this.run(()=>this.addAtEnd(this.store.current(region)??region,file)),`Add “${region.title}” to the end of…`).open();
 }
 /** Adds the embed of a region at the end of a note. */
 async addAtEnd(region:Region,file:TFile){
  await changeNote(this.app,file,text=>appendEmbed(text,this.embedText(region,file.path)));
  new Notice(`Added “${region.title}” to the end of ${file.basename}.`);
 }
 /** Writes an embed on its own line at the cursor, and leaves the cursor after it. */
 private placeEmbed(editor:Editor,embed:string){
  const cursor=editor.getCursor(),at=embedInsertion(editor.getLine(cursor.line),cursor.ch,embed);
  editor.replaceRange(at.text,{line:cursor.line,ch:at.ch});
  const lines=at.text.split('\n');
  editor.setCursor({line:cursor.line+lines.length-1,ch:(lines.length>1?0:at.ch)+lines[lines.length-1].length});
 }
 /** A region as writing embeds it: `![[Eyes]]`, as short as the link can be from `from`. */
 embedText({notePath}:Pick<Region,'notePath'>,from=''){
  const file=this.app.vault.getAbstractFileByPath(notePath);
  return `![[${file instanceof TFile?this.app.metadataCache.fileToLinktext(file,from,true):titleOf(notePath)}]]`;
 }
 /** The notes that embed or link a region note, itself excluded. */
 linkingNotes(notePath:string){return Object.entries(this.app.metadataCache.resolvedLinks).filter(([from,links])=>from!==notePath&&links[notePath]).map(([from])=>from).sort();}
 /**
  * True when a region may be deleted. A deleted note can be brought back by undo, and later from the
  * trash, so only an owner whose files are deleted for good is asked.
  */
 async confirmDelete(region:Region):Promise<boolean>{
  // Obsidian has no public way to read this setting. When it cannot be read, ask.
  const trash=(this.app.vault as unknown as {getConfig?:(name:string)=>unknown}).getConfig?.('trashOption');
  if(trash==='system'||trash==='local')return true;
  return new Promise<boolean>(resolve=>this.track(new DeleteRegionModal(this,region,this.linkingNotes(region.notePath).length,trash==='none',resolve)));
 }
 /** Opens the editor on an image. Image Graph calls this. */
 async openImage(candidate:ImageCandidate){
  if(isPdf(candidate.value)){await this.askForPage(candidate);return;}
  // A page is there at once.
  if(!pageOfLink(candidate.value))new Notice(/^https?:/.test(candidate.value)?'Saving an image snapshot…':'Opening image…',2000);
  const source=await prepareImage(this.app,candidate);
  await this.showEditor({path:source.path,...(source.articlePath?{articlePath:source.articlePath}:{}),...(source.originalUrl?{originalUrl:source.originalUrl}:{})});
 }
 /** The page of a PDF that is on the screen in Obsidian's own view. */
 private pageSeen(file:TFile){
  const view=this.app.workspace.getActiveViewOfType(ItemView);
  if(view?.getViewType()!=='pdf'||this.app.workspace.getActiveFile()!==file)return undefined;
  const page=pageInFront(view.contentEl);return page?pagePath(file.path,page):undefined;
 }
 private async openPageInFront(view:ItemView){
  const file=this.app.vault.getFileByPath(String(view.getState().file)),page=pageInFront(view.contentEl);
  if(file)await this.openImage({value:page?pagePath(file.path,page):file.path,label:file.name});
 }
 private async askForPage(candidate:ImageCandidate){
  const file=this.app.metadataCache.getFirstLinkpathDest(candidate.value,candidate.articlePath??'')??this.app.vault.getFileByPath(candidate.value);
  if(!file)throw new Error('This PDF is not in the vault.');
  const count=await this.pages.count(file.path),open=(page:number)=>this.run(()=>this.openImage({...candidate,value:pagePath(file.path,page)}));
  if(count===1){open(1);return;}
  this.track(new PageModal(this.app,file.name,count,open,modal=>this.untrack(modal)));
 }
 /** Marks the page of the PDF in front. When no PDF is in front, the owner chooses one, first from those of the note. */
 private choosePage(){this.run(async()=>{
  const active=this.app.workspace.getActiveFile(),seen=active&&this.pageSeen(active);
  if(active&&isPdf(active.path)){await this.openImage({value:seen??active.path,label:active.name});return;}
  const here=active?.extension==='md'?articleImages(await this.app.vault.cachedRead(active),active.path).filter(({value})=>isPdf(fileIn(value))):[],all=[...here,...this.pdfs()];
  if(!all.length){new Notice('There is no PDF in this vault.');return;}
  new Picker(this.app,all,i=>`${i.articlePath?'This note · ':''}${i.label}`,i=>this.run(()=>this.openImage(i)),'Choose a PDF').open();
 });}
 private pdfs():ImageCandidate[]{return this.app.vault.getFiles().filter(({path})=>isPdf(path)).sort((a,b)=>b.stat.mtime-a.stat.mtime).map(({path})=>({value:path,label:path}));}
 chooseImage(){this.run(async()=>{
  const active=this.app.workspace.getActiveFile();let images:ImageCandidate[]=[];
  if(active?.extension==='md')images=articleImages(await this.app.vault.cachedRead(active),active.path);
  if(active&&isImage(active.path))images.unshift({value:active.path,label:active.basename});
  const seen=active&&this.pageSeen(active);if(seen)images.unshift({value:seen,label:sayName(seen)});
  const local=this.app.vault.getFiles().filter(f=>isImage(f.path)&&!images.some(i=>i.value===f.path)).map(f=>({value:f.path,label:f.path}));
  images.push(...local,...this.pdfs());
  if(!images.length){new Notice('Open a note containing images, or add an image or a PDF to your vault.');return;}
  new Picker(this.app,images,i=>`${i.articlePath?'This note · ':''}${i.label}`,i=>this.run(()=>this.openImage(i)),'Choose an image or a PDF to annotate').open();
 });}
 /** Lets the owner choose a region by its crop. `without` are the ids of regions that are no choice. The newest is the first, as on the wall. */
 chooseRegion(placeholder:string,without:string[],choose:(region:Region)=>void){
  const regions=this.store.allRegions().filter(({id})=>!without.includes(id)).reverse();
  if(!regions.length){new Notice('There is no other region.');return;}
  new RegionPicker(this.app,regions,ready=>new RegionCrops(this.images,new DeviceCutter(),()=>[],ready),choose,placeholder).open();
 }
 /** Shows regions beside each other in a new tab. The comparison of a note that is open already comes forward, also when Obsidian has not loaded its tab since the start. */
 async compare(chosen:Chosen){
  const {workspace}=this.app,open=chosen.note===undefined?undefined:workspace.getLeavesOfType(COMPARE_VIEW).find(leaf=>leaf.getViewState().state?.note===chosen.note),leaf=open??workspace.getLeaf('tab');
  if(!open)await leaf.setViewState({type:COMPARE_VIEW,state:{...chosen},active:true});
  await workspace.revealLeaf(leaf);workspace.setActiveLeaf(leaf,{focus:true});
 }
 /** Compares a region with another one that the owner chooses. */
 compareWith(region:Region){this.chooseRegion(`Compare “${region.title}” with…`,[region.id],other=>this.run(()=>this.compare({regions:[region,other].map(({id,notePath:note})=>({id,note}))})));}
 /** The regions that the note in front shows. When it shows fewer than two, the owner selects them on the wall. */
 private async compareHere(){
  const note=this.app.workspace.getActiveFile(),isNote=this.app.workspace.getActiveViewOfType(MarkdownView)?.file===note;
  if(note&&isNote&&this.isReady&&shownIn(this.app,this.store,note).length>1){await this.compare({regions:[],note:note.path});return;}
  await this.browse(true);
 }
 /** The numbered picture of the image in front: in the editor, in a tab of its own, or in the note. When that is not one image, the owner chooses. */
 private numberedHere(){
  const {workspace,metadataCache}=this.app,all=[...new Set(this.store.allRegions().map(({source})=>source.path))].filter(path=>this.resourceUrl(path)).sort();
  if(!all.length){new Notice('There are no regions yet. Annotate an image first.');return;}
  const note=workspace.getActiveFile(),region=note&&this.store.regionAt(note.path),front=workspace.getActiveViewOfType(ImageEditorView)?.imagePath??(region&&!('problem' in region)?region.source.path:note?this.pageSeen(note)??note.path:undefined);
  if(front&&all.includes(front)){this.numberedPicture(front);return;}
  const shown=note?new Set([...isPdf(note.path)?all.filter(path=>fileIn(path)===note.path):[],...Object.keys(metadataCache.resolvedLinks[note.path]??{}),...shownIn(this.app,this.store,note).flatMap(({id})=>this.store.getRegion(id)?.source.path??[])]):new Set<string>(),here=all.filter(path=>shown.has(path)||shown.has(fileIn(path)));
  if(here.length===1){this.numberedPicture(here[0]);return;}
  const choices=[...here,...all.filter(path=>!here.includes(path))];
  new Picker(this.app,choices,path=>`${here.includes(path)?`${note&&isPdf(note.path)?'This PDF':'This note'} · `:''}${sayPath(path)} (${counted(this.store.regionsForImage(path).length,'region')})`,path=>this.numberedPicture(path),'Choose an image with regions').open();
 }
 /** Shows an image with a number on each region and a legend, and writes that as a new picture when the owner says so. */
 numberedPicture(path:string){
  if(!this.store.regionsForImage(path).length){new Notice('This image has no regions yet. Draw one first.');return;}
  // The file and not its path: it can be moved while the window is open.
  const image=this.app.vault.getFileByPath(fileIn(path));
  this.track(new NumberedModal(this.app,{
   cutter:new DeviceCutter(),read:()=>this.readNumbered(path),closed:modal=>this.untrack(modal),
   open:async(cutter,image)=>{
    if(await this.images.points(image)>this.images.most)throw new Error('This image is too large to open on this device. Make the picture on a computer.');
    try{await cutter.open(await this.images.read(image),image);}catch(error){throw pageIn(image)?error:new Error('This image cannot be opened.');}
   },
   save:(picture,title)=>this.saveNumbered(image?inFile(path,image.path):path,picture,title),
  }));
 }
 private async readNumbered(path:string):Promise<Numbered>{
  const {store}=this,regions=store.regionsForImage(path),article=regions.find(region=>region.source.articlePath)?.source.articlePath;
  const entries=await Promise.all(regions.map(async({id,title,notePath,geometry})=>{const file=this.app.vault.getAbstractFileByPath(notePath);const {text,lacks}=readWords(file instanceof TFile?bodyOf(await seenText(this.app,file)):'');return{id,key:id,title,geometry,words:text,...(lacks?{lacks}:{})};}));
  const broken=store.brokenRegions().filter(({imagePath})=>imagePath===path).length,changed=regions.filter(({notePath})=>this.pictureWord(notePath)).length;
  const warnings=[broken?`${counted(broken,'region')} of this image cannot be shown, and ${broken===1?'is':'are'} not in the picture. Repair ${broken===1?'it':'them'} first with “Repair image regions”.`:'',changed?`The image changed under ${counted(changed,'region')}. Look if the numbers are in the right place.`:''].filter(Boolean);
  return{path,size:await this.imageSize(path),title:sayTitle(article??path),from:publicAddress(regions.find(region=>region.source.originalUrl)?.source.originalUrl??''),entries,warnings};
 }
 /** Writes the picture beside its image. The folder of the web images is cleaned up by the plugin, so from there it goes where Obsidian puts attachments. */
 private async saveNumbered(path:string,picture:Blob,title:string){
  const {fileManager,workspace}=this.app,extension=picture.type==='image/png'?'png':'jpg',name=freeFileName(this.app,`${shortName(title.trim()||sayTitle(path))} numbered`,extension);
  const folder=path.includes('/')?path.slice(0,path.lastIndexOf('/')):'',article=this.store.regionsForImage(path).find(region=>region.source.articlePath)?.source.articlePath;
  const target=path.startsWith(`${ROOT}/`)?await fileManager.getAvailablePathForAttachment(name,article):folder?`${folder}/${name}`:name,at=target.includes('/')?target.slice(0,target.lastIndexOf('/')):'';
  if(at)await ensureFolder(this.app,at);
  const file=await createWhole(this.app,target,await picture.arrayBuffer());
  new Notice(`Saved “${file.name}” ${at?`in the folder “${at}”`:'in the vault'}. The image itself is not changed.`,8000);
  await workspace.getLeaf('tab').openFile(file);
 }
 /** Opens the wall of all regions, or brings its tab forward as it was left. `isPicking`: to select the regions of a comparison. */
 private async browse(isPicking=false){
  if(this.isReady&&!this.store.allRegions().length&&!this.store.brokenRegions().length){this.chooseImage();return;}
  const open=this.app.workspace.getLeavesOfType(BROWSE_VIEW)[0],leaf=open??this.app.workspace.getLeaf('tab');
  if(!open)await leaf.setViewState({type:BROWSE_VIEW,active:true});
  await this.app.workspace.revealLeaf(leaf);this.app.workspace.setActiveLeaf(leaf);
  if(leaf.view instanceof BrowseView)leaf.view.begin(isPicking);
 }
 private async cleanupProgress<T>(action:(options:MediaCleanupOptions)=>Promise<T>):Promise<T>{
  const modal=new CleanupProgressModal(this);this.track(modal);
  try{return await action({signal:modal.controller.signal,onProgress:(done,total)=>modal.progress(done,total)});}
  finally{modal.close();}
 }
 private async reviewUnusedMedia():Promise<void>{
  if(this.editors().length){new Notice('Close the image editor tabs before cleaning up snapshots.');return;}
  const report=await this.cleanupProgress(options=>scanMediaCleanup(this.app,this.store.imagePaths(),options));
  if(!report.candidates.length){new Notice('No unused image snapshots found.');return;}
  this.track(new ReviewModal(this,'Clean up unused image snapshots',report.candidates.map(file=>`${file.path} (${Math.ceil(file.size/1024)} KB)`),'Move to trash',async()=>{
   if(this.editors().length)throw new Error('Close the image editor tabs before cleaning up snapshots.');
   const removed=await this.cleanupProgress(options=>trashUnusedMedia(this.app,async()=>this.store.imagePaths(),report.candidates.map(file=>file.path),options));
   new Notice(`${removed.length} unused image snapshots moved to trash. Images now in use were kept.`);
  }));
 }
}

/** An index written before region notes: its regions carry no note, or it lists connections. */
function isOldIndex(text:string){
 try{const value=JSON.parse(text) as {regions?:Array<{notePath?:unknown}>;connections?:unknown[]};return !!value.connections?.length||!!value.regions?.some(region=>typeof region.notePath!=='string');}
 catch{return true;}
}

class DeleteRegionModal extends Modal {
 private answered=false;
 constructor(private plugin:ImageAnnotationPlugin,private region:Region,private links:number,private forGood:boolean,private resolve:(confirmed:boolean)=>void){super(plugin.app);onePress(this.containerEl);}
 onOpen(){
  this.setTitle(`Delete “${this.region.title}”?`);
  this.contentEl.createEl('p',{text:`${this.forGood?'Obsidian is set to delete files permanently, so its note will not be in the trash.':'Its note is deleted, with everything you wrote in it.'} Undo can bring it back only while this tab is open.`});
  if(this.links)this.contentEl.createEl('p',{text:`${this.links===1?'1 note links':`${this.links} notes link`} to it. Those links stay, and show as unresolved.`});
  const buttons=this.contentEl.createDiv({cls:'modal-button-container'});
  new ButtonComponent(buttons).setButtonText('Cancel').onClick(()=>this.close());
  new ButtonComponent(buttons).setButtonText('Delete').setClass('mod-warning').onClick(()=>{this.answered=true;this.resolve(true);this.close();});
 }
 onClose(){if(!this.answered)this.resolve(false);this.contentEl.empty();this.plugin.untrack(this);}
}

class ReviewModal extends Modal {
 constructor(private plugin:ImageAnnotationPlugin,private title:string,private paths:string[],private actionLabel:string,private action:()=>Promise<void>){super(plugin.app);onePress(this.containerEl);}
 onOpen(){
  this.setTitle(this.title);
  this.contentEl.createEl('p',{text:'Review the affected files before continuing.'});
  const list=this.contentEl.createEl('ul');for(const path of this.paths)list.createEl('li',{text:path});
  const error=this.contentEl.createEl('p',{cls:'ia-error'});error.setAttribute('role','alert');
  const cancel=this.contentEl.createEl('button',{text:'Cancel'});cancel.onclick=()=>this.close();
  const apply=this.contentEl.createEl('button',{text:this.actionLabel,cls:'mod-warning'});
  apply.onclick=()=>{apply.disabled=true;cancel.disabled=true;void this.action().then(()=>this.close()).catch((reason:unknown)=>{error.setText(message(reason));apply.disabled=false;cancel.disabled=false;});};
 }
 onClose(){this.contentEl.empty();this.plugin.untrack(this);}
}

class CleanupProgressModal extends Modal {
 readonly controller=new AbortController();
 private status?:HTMLElement;
 constructor(private plugin:ImageAnnotationPlugin){super(plugin.app);onePress(this.containerEl);}
 onOpen(){
  this.setTitle('Checking image snapshots');
  this.status=this.contentEl.createEl('p',{text:'Checking references…'});
  const cancel=this.contentEl.createEl('button',{text:'Cancel'});cancel.onclick=()=>this.close();
 }
 progress(done:number,total:number){this.status?.setText(`Checked ${done} of ${total} documents. Keeping referenced images safe.`);}
 onClose(){this.controller.abort();this.plugin.untrack(this);}
}
