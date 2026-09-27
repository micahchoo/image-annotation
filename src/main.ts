import { App, ButtonComponent, FuzzySuggestModal, MarkdownRenderChild, Menu, Modal, Notice, Plugin, Scope, TFile } from 'obsidian';
import type { ImageRef, MediaSource, Region, RegionEditorHandle } from './types';
import { INDEX_PATH, ROOT, RegionStore } from './store';
import { mountRegionEditor } from './region-editor';
import { CROP_LANGUAGE } from './region-note';
import { renderCrop, type CropHost } from './crop-block';
import { articleImages, ImageCandidate, imageSize, isImage, prepareImage } from './media';
import { scanMediaCleanup, trashUnusedMedia, type MediaCleanupOptions } from './media-cleanup';
import { makeMovable } from './modal-drag';
import { ensureFolder } from './folders';

/** Where new region notes go. A setting in the next phase. */
const REGION_FOLDER='Regions';
/** A copy of a pre-0.2 index, kept once before the first cache write replaces it. Its regions had no notes. */
const OLD_INDEX=`${ROOT}/index-0.1.json`;

const message=(error:unknown)=>error instanceof Error?error.message:String(error);
const nameOf=(path:string)=>path.split('/').pop()!.replace(/\.md$/,'');
class Picker<T> extends FuzzySuggestModal<T> {
 constructor(app:App,private items:T[],private label:(item:T)=>string,private choose:(item:T)=>void,placeholder:string){super(app);this.setPlaceholder(placeholder);}
 getItems(){return this.items;}
 getItemText(item:T){return this.label(item);}
 onChooseItem(item:T){this.close();window.setTimeout(()=>this.choose(item),0);}
}

export default class ImageAnnotationPlugin extends Plugin implements CropHost {
 store!:RegionStore;
 /** Crop blocks on screen, by the region note they draw, so a changed note redraws its crops. */
 private crops=new Map<string,Set<()=>void>>();
 private modals=new Set<Modal>();
 private imageMenus=new WeakMap<Menu,ImageCandidate>();
 private sizes=new Map<string,Promise<{width:number;height:number}>>();
 private indexTimer:number|undefined;
 /** Where the owner last dragged the editor, so the next one opens there. */
 editorOffset={x:0,y:0};
 async onload(){
  this.store=new RegionStore(this.app,()=>REGION_FOLDER);
  this.addCommand({id:'annotate-image',name:'Annotate an image',callback:()=>this.chooseImage()});
  this.addCommand({id:'browse-regions',name:'Browse image regions',callback:()=>this.chooseRegion()});
  this.addCommand({id:'clean-unused-snapshots',name:'Clean up unused image snapshots',callback:()=>this.run(()=>this.reviewUnusedMedia())});
  this.addRibbonIcon('scan','Annotate an image',()=>this.chooseImage());
  this.registerEvent(this.app.workspace.on('file-menu',(menu,file)=>{
   if(file instanceof TFile&&isImage(file.path))this.addImageMenuItem(menu,{value:file.path,label:file.basename});
  }));
  this.registerDomEvent(document,'contextmenu',(event:MouseEvent)=>{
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
   const child=new MarkdownRenderChild(el);ctx.addChild(child);
   const path=ctx.sourcePath,draw=()=>this.run(()=>renderCrop(this,path,el));
   if(!this.crops.has(path))this.crops.set(path,new Set());
   this.crops.get(path)!.add(draw);
   child.register(()=>{const set=this.crops.get(path);set?.delete(draw);if(!set?.size)this.crops.delete(path);});
   draw();
  });
  // The metadata cache holds every note's properties only once the layout is ready.
  this.app.workspace.onLayoutReady(()=>this.run(async()=>{
   await this.store.load();this.regionsChanged();
   this.registerEvent(this.app.metadataCache.on('changed',file=>this.run(async()=>{if(await this.store.noteChanged(file))this.regionsChanged(file.path);})));
   this.registerEvent(this.app.vault.on('delete',file=>{if(this.store.noteRemoved(file.path))this.regionsChanged(file.path);}));
   this.registerEvent(this.app.vault.on('rename',(file,oldPath)=>this.run(async()=>{if(file instanceof TFile&&await this.store.noteRenamed(file,oldPath))this.regionsChanged(file.path);})));
  }));
  this.register(()=>window.clearTimeout(this.indexTimer));
 }
 onunload(){for(const modal of this.modals)modal.close();this.modals.clear();this.crops.clear();}
 private addImageMenuItem(menu:Menu,candidate:ImageCandidate){
  const previous=this.imageMenus.get(menu);
  if(!previous||candidate.articlePath)this.imageMenus.set(menu,candidate);
  if(previous)return;
  menu.addItem(item=>item.setTitle('Annotate image').setIcon('scan').onClick(()=>this.run(()=>this.openImage(this.imageMenus.get(menu)!))));
 }
 run(action:()=>Promise<unknown>){void action().catch(e=>new Notice(`Image Annotation: ${message(e)}`,8000));}
 /** Redraws the crops of one region note, or of all when no path is given, and refreshes the index. */
 regionsChanged(path?:string){
  for(const [notePath,draws] of this.crops)if(!path||notePath===path)for(const draw of draws)draw();
  window.clearTimeout(this.indexTimer);this.indexTimer=window.setTimeout(()=>this.run(()=>this.writeIndex()),500);
 }
 /** `index.json` is a cache for Image Graph. The region notes are the record; this file only mirrors them. */
 private async writeIndex(){
  const text=this.store.indexText();
  const file=this.app.vault.getAbstractFileByPath(INDEX_PATH);
  if(!(file instanceof TFile)){
   if(!this.store.allRegions().length)return;
   await ensureFolder(this.app,ROOT);await this.app.vault.create(INDEX_PATH,text);return;
  }
  const current=await this.app.vault.read(file);
  if(current===text)return;
  if(isOldIndex(current)&&!this.app.vault.getAbstractFileByPath(OLD_INDEX))await this.app.vault.copy(file,OLD_INDEX);
  await this.app.vault.modify(file,text);
 }
 track(modal:Modal){this.modals.add(modal);modal.open();}
 untrack(modal:Modal){this.modals.delete(modal);}
 regionAt(notePath:string){return this.store.regionAt(notePath);}
 resourceUrl(path:string){const file=this.app.vault.getAbstractFileByPath(path);return file instanceof TFile?this.app.vault.getResourcePath(file):'';}
 imageSize(url:string){
  let size=this.sizes.get(url);
  if(!size){size=imageSize(url);this.sizes.set(url,size);size.catch(()=>this.sizes.delete(url));}
  return size;
 }
 /** Opens the editor on a region's image with the region selected. Image Graph calls this. */
 openRegion(id:string){this.run(async()=>{
  const region=this.store.getRegion(id);if(!region){new Notice('This region could not be found. Its note may have been deleted.');return;}
  const url=this.resourceUrl(region.source.path);if(!url){new Notice(`The image “${region.source.path}” is not in this vault.`);return;}
  this.showEditor({...region.source,...await this.imageSize(url)},id);
 });}
 async openNote(region:Region){await this.app.workspace.openLinkText(region.notePath,'',true);}
 async openArticle(source:ImageRef){await this.app.workspace.openLinkText(source.articlePath??source.path,'',true);}
 showEditor(source:MediaSource,selectedId?:string){
  if(!this.resourceUrl(source.path)){new Notice('The source image is missing. Restore it to its recorded vault path.');return;}
  this.track(new ImageModal(this,source,selectedId));
 }
 /** Opens the editor on an image. Image Graph calls this. */
 async openImage(candidate:ImageCandidate){
  new Notice(/^https?:/.test(candidate.value)?'Saving an image snapshot…':'Opening image…',2000);
  this.showEditor(await prepareImage(this.app,candidate));
 }
 chooseImage(){this.run(async()=>{
  const active=this.app.workspace.getActiveFile();let images:ImageCandidate[]=[];
  if(active?.extension==='md')images=articleImages(await this.app.vault.cachedRead(active),active.path);
  if(active&&isImage(active.path))images.unshift({value:active.path,label:active.basename});
  const local=this.app.vault.getFiles().filter(f=>isImage(f.path)&&!images.some(i=>i.value===f.path)).map(f=>({value:f.path,label:f.path}));
  images.push(...local);
  if(!images.length){new Notice('Open a note containing images, or add an image to your vault.');return;}
  new Picker(this.app,images,i=>`${i.articlePath?'This note · ':''}${i.label}`,i=>this.run(()=>this.openImage(i)),'Choose an image to annotate').open();
 });}
 chooseRegion(){
  const regions=this.store.allRegions();if(!regions.length){this.chooseImage();return;}
  new Picker(this.app,regions,r=>`${r.title} · ${nameOf(r.source.articlePath??r.source.path)}`,r=>this.openRegion(r.id),'Choose a region').open();
 }
 /** How many other notes link to or embed a region note. */
 linksTo(notePath:string){return Object.entries(this.app.metadataCache.resolvedLinks).filter(([from,links])=>from!==notePath&&links[notePath]).length;}
 private async cleanupProgress<T>(action:(options:MediaCleanupOptions)=>Promise<T>):Promise<T>{
  const modal=new CleanupProgressModal(this);this.track(modal);
  try{return await action({signal:modal.controller.signal,onProgress:(done,total)=>modal.progress(done,total)});}
  finally{modal.close();}
 }
 private async reviewUnusedMedia():Promise<void>{
  if([...this.modals].some(modal=>modal instanceof ImageModal)){new Notice('Close the image editor before cleaning up snapshots.');return;}
  const report=await this.cleanupProgress(options=>scanMediaCleanup(this.app,this.store.imagePaths(),options));
  if(!report.candidates.length){new Notice('No unused image snapshots found.');return;}
  this.track(new ReviewModal(this,'Clean up unused image snapshots',report.candidates.map(file=>`${file.path} (${Math.ceil(file.size/1024)} KB)`),'Move to trash',async()=>{
   if([...this.modals].some(modal=>modal instanceof ImageModal))throw new Error('Close the image editor before cleaning up snapshots.');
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

/** Asks which note an image came from, when several embed it. Escape answers "none". */
class SourcePicker extends FuzzySuggestModal<string|null> {
 private answered=false;
 constructor(app:App,private paths:string[],private answer:(path:string|undefined)=>void){super(app);this.setPlaceholder('Which note did this image come from?');}
 getItems(){return [...this.paths,null];}
 getItemText(path:string|null){return path===null?'No source note':path.replace(/\.md$/,'');}
 onChooseItem(path:string|null){this.answered=true;this.answer(path??undefined);}
 // Obsidian closes the modal before it reports the choice; wait a turn so a choice wins.
 onClose(){window.setTimeout(()=>{if(!this.answered)this.answer(undefined);},0);}
}

class ImageModal extends Modal {
 private handle?:RegionEditorHandle;
 /** The image as its regions record it. Its source note is settled once, then reused. */
 private image:ImageRef;
 private sourceSettled:boolean;
 constructor(private plugin:ImageAnnotationPlugin,private source:MediaSource,private selectedId?:string){
  super(plugin.app);
  this.image={path:source.path,...(source.articlePath?{articlePath:source.articlePath}:{}),...(source.originalUrl?{originalUrl:source.originalUrl}:{})};
  this.sourceSettled=!!source.articlePath;
  // The modal's own Escape handler closes it before the editor sees the key. Escape discards a
  // drawing first; only an Escape with nothing to discard closes the editor.
  this.scope=new Scope(this.app.scope);
  this.scope.register([],'Escape',event=>{if(!event.defaultPrevented&&!this.handle?.cancel())this.close();return false;});
 }
 onOpen(){
  this.modalEl.addClass('ia-image-modal');this.setTitle(this.source.articlePath?`Image in ${nameOf(this.source.articlePath)}`:this.source.path.startsWith(`${ROOT}/`)?'Annotate image':nameOf(this.source.path));
  makeMovable(this,this.plugin.editorOffset,offset=>this.plugin.editorOffset=offset);
  const {store}=this.plugin;
  this.handle=mountRegionEditor(this.contentEl,{source:this.source,imageUrl:this.plugin.resourceUrl(this.source.path),regions:store.regionsForImage(this.source.path),selectedId:this.selectedId,
   onCreate:async(geometry,title)=>{const region=await store.create(await this.settledImage(),geometry,title);this.plugin.regionsChanged(region.notePath);return region;},
   onOpenNote:region=>this.plugin.run(()=>this.plugin.openNote(region)),
   onUpdate:async(region,geometry,title)=>{
    let updated=region;
    if(title!==region.title)updated=await store.rename(region.id,title);
    if(JSON.stringify(geometry)!==JSON.stringify(region.geometry))updated=await store.setShape(region.id,geometry);
    this.plugin.regionsChanged(updated.notePath);return updated;
   },
   onDelete:region=>this.deleteRegion(region),
   onOpenArticle:this.source.articlePath?()=>this.plugin.run(()=>this.plugin.openArticle(this.image)):undefined,
  });
 }
 /**
  * The image with its source note, found the first time a region is saved: from the note the
  * editor was opened from, another region of the image, the one note that embeds it, or the
  * owner's answer when several do. "No source note" is an answer too, kept until the editor closes.
  */
 private async settledImage():Promise<ImageRef>{
  if(this.sourceSettled)return this.image;
  const answer=this.plugin.store.sourceNoteOf(this.image.path);
  const articlePath=answer.choose?await new Promise<string|undefined>(resolve=>new SourcePicker(this.app,answer.choose!,resolve).open()):answer.known;
  this.sourceSettled=true;
  if(articlePath)this.image={...this.image,articlePath};
  return this.image;
 }
 private async deleteRegion(region:Region):Promise<boolean>{
  const confirmed=await new Promise<boolean>(resolve=>this.plugin.track(new DeleteRegionModal(this.plugin,region,this.plugin.linksTo(region.notePath),resolve)));
  if(!confirmed)return false;
  await this.plugin.store.remove(region.id);this.plugin.regionsChanged(region.notePath);
  return true;
 }
 onClose(){this.handle?.destroy();this.contentEl.empty();this.plugin.untrack(this);}
}

class DeleteRegionModal extends Modal {
 private answered=false;
 constructor(private plugin:ImageAnnotationPlugin,private region:Region,private links:number,private resolve:(confirmed:boolean)=>void){super(plugin.app);}
 onOpen(){
  this.setTitle(`Delete “${this.region.title}”?`);
  this.contentEl.createEl('p',{text:'Its note goes to the trash, with everything you wrote in it.'});
  if(this.links)this.contentEl.createEl('p',{text:`${this.links===1?'1 note links':`${this.links} notes link`} to it. Those links stay, and show as unresolved.`});
  const buttons=this.contentEl.createDiv({cls:'modal-button-container'});
  new ButtonComponent(buttons).setButtonText('Cancel').onClick(()=>this.close());
  new ButtonComponent(buttons).setButtonText('Delete').setClass('mod-warning').onClick(()=>{this.answered=true;this.resolve(true);this.close();});
 }
 onClose(){if(!this.answered)this.resolve(false);this.contentEl.empty();this.plugin.untrack(this);}
}

class ReviewModal extends Modal {
 constructor(private plugin:ImageAnnotationPlugin,private title:string,private paths:string[],private actionLabel:string,private action:()=>Promise<void>){super(plugin.app);}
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
 constructor(private plugin:ImageAnnotationPlugin){super(plugin.app);}
 onOpen(){
  this.setTitle('Checking image snapshots');
  this.status=this.contentEl.createEl('p',{text:'Checking references…'});
  const cancel=this.contentEl.createEl('button',{text:'Cancel'});cancel.onclick=()=>this.close();
 }
 progress(done:number,total:number){this.status?.setText(`Checked ${done} of ${total} documents. Keeping referenced images safe.`);}
 onClose(){this.controller.abort();this.plugin.untrack(this);}
}
