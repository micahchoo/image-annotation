import { App, TFile, normalizePath, requestUrl } from 'obsidian';
import type { ImageRef } from './types';
import { ensureFolder } from './folders';
import { IMG_TAG, isImage } from './image-paths';
import { isPdf, pageOfLink, pagePath, sayName } from './page-paths';
export { isImage } from './image-paths';
export interface ImageCandidate { value: string; label: string; articlePath?: string; articleLine?: number }
/** An image's size in pixels, read by loading it. */
export const imageSize = (url: string) => dimensions(url);
/** The images that a note shows, and the PDFs that it shows or links to, with the page when the link names one. */
export function articleImages(text: string, articlePath: string): ImageCandidate[] {
 const result: ImageCandidate[]=[];
 const add=(value:string,label:string,offset:number)=> {
  const file=value.split(/[?#]/)[0];
  if(isPdf(file)&&!/^[a-z][a-z\d+.-]*:/i.test(value)) {
   const page=pageOfLink(value),path=page?pagePath(file,page):file;
   if(!result.some(other=>other.value===path))result.push({value:path,label:sayName(path),articlePath,articleLine:text.slice(0,offset).split('\n').length-1});
   return;
  }
  if (!value || (!/^https?:\/\//i.test(value) && !isImage(value))) return;
  if (/^https?:\/\//i.test(value) && !isImage(value)) return;
  result.push({value,label:label || value.split('/').pop() || value,articlePath,articleLine:text.slice(0,offset).split('\n').length-1});
 };
 for (const m of text.matchAll(/(!?)\[\[([^\]]+)\]\]/g)) { const [path,label]=m[2].split('|');if(m[1]||isPdf(path.split('#')[0]))add(path,label,m.index); }
 for (const m of text.matchAll(/!\[([^\]]*)\]\(\s*/g)) {
  let i=m.index+m[0].length;const start=i;let depth=0;
  if(text[i]==='<') {const end=text.indexOf('>',i);if(end>=0)add(text.slice(i+1,end),m[1],m.index);continue;}
  for(;i<text.length;i++) {
   if(text[i]==='\\'&&i+1<text.length){i++;continue;}
   if(text[i]==='(')depth++;
   else if(text[i]===')'){if(depth===0)break;depth--;}
   else if(/\s/.test(text[i])&&depth===0)break;
  }
  if(depth===0)add(text.slice(start,i).replace(/\\([()])/g,'$1'),m[1],m.index);
 }
 for(const m of text.matchAll(IMG_TAG))add(m[1].replace(/&amp;/g,'&'),'Image',m.index);
 return result.sort((a,b)=>(a.articleLine??0)-(b.articleLine??0));
}
const MEDIA='Image Annotation/Media';
/** Characters a snapshot name keeps of its source note: a long title plus the suffix must still fit a file name. */
const STEM_LENGTH=150;

async function sha256(data:ArrayBuffer){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data))).map(b=>b.toString(16).padStart(2,'0')).join('');}

/** `<source note> - image - b2df.jpg`: readable, and the name leads back to the note. The note's absence reads "Web image". */
export function snapshotName(articlePath:string|undefined,hash:string,extension:string,length=4):string {
 const stem=(articlePath?articlePath.split('/').pop()!.replace(/\.md$/i,''):'Web image').slice(0,STEM_LENGTH).trim();
 return `${stem} - image - ${hash.slice(0,length)}.${extension}`;
}

/** A snapshot already holding these bytes: one named with the whole hash (before 0.2), or one whose short hash agrees and whose bytes match. */
async function sameSnapshot(app:App,hash:string,extension:string):Promise<TFile|undefined> {
 const old=app.vault.getAbstractFileByPath(`${MEDIA}/${hash}.${extension}`);
 if(old instanceof TFile)return old;
 const short=new RegExp(` - image - ([0-9a-f]{4,64})\\.${extension}$`);
 for(const file of app.vault.getFiles()){
  const match=file.path.startsWith(`${MEDIA}/`)?short.exec(file.name):null;
  if(match&&hash.startsWith(match[1])&&await sha256(await app.vault.readBinary(file))===hash)return file;
 }
 return undefined;
}

/** The shortest hash that names no other file: four characters, then eight, then all of it. */
function freeSnapshotPath(app:App,articlePath:string|undefined,hash:string,extension:string):string {
 for(const length of [4,8,64]){const path=`${MEDIA}/${snapshotName(articlePath,hash,extension,length)}`;if(!app.vault.getAbstractFileByPath(path))return path;}
 throw new Error('A different file already holds this snapshot’s name.');
}

async function dimensions(url:string):Promise<{width:number;height:number}> {
 return new Promise((resolve,reject)=>{ const img=new Image();const timer=window.setTimeout(()=>{img.src='';reject(new Error('Image took too long to load.'));},20000);img.onload=()=>{window.clearTimeout(timer);resolve({width:img.naturalWidth,height:img.naturalHeight});};img.onerror=()=>{window.clearTimeout(timer);reject(new Error('This image could not be opened.'));};img.src=url; });
}
/** `pageSize` reads the size of a page of a PDF. */
export async function prepareImage(app:App,candidate:ImageCandidate):Promise<ImageRef> {
 let file:TFile;let originalUrl:string|undefined;
 if(/^https?:\/\//i.test(candidate.value)) {
  originalUrl=candidate.value;
  // A HEAD request is only an early rejection. Some servers omit or lie about
  // Content-Length, so the downloaded bytes remain the authoritative check.
  let declaredTooLarge = false;
  try {
   const head=await requestUrl({url:originalUrl,method:'HEAD',throw:false});
   const contentLength=head.headers['content-length']??head.headers['Content-Length'];
   const declaredSize=contentLength===undefined?NaN:Number(contentLength);
   declaredTooLarge=head.status>=200&&head.status<300&&Number.isFinite(declaredSize)&&declaredSize>40*1024*1024;
  } catch {
   // HEAD is best effort. Continue because many image hosts reject HEAD.
  }
  if(declaredTooLarge)throw new Error('This image exceeds the 40 MB snapshot limit.');
  const response=await requestUrl({url:originalUrl,throw:true});
  if(response.arrayBuffer.byteLength>40*1024*1024)throw new Error('This image exceeds the 40 MB snapshot limit.');
  const mime=(response.headers['content-type']??'').split(';')[0].trim();
  const extension=({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/bmp':'bmp','image/avif':'avif'} as Record<string,string>)[mime];
  if(!extension)throw new Error('Remote snapshots support PNG, JPEG, WebP, GIF, BMP, and AVIF images.');
  // Content is the identity: the same picture from two notes is one snapshot, a changed one is new.
  const hash=await sha256(response.arrayBuffer);
  await ensureFolder(app,MEDIA);
  file=await sameSnapshot(app,hash,extension)??await app.vault.createBinary(freeSnapshotPath(app,candidate.articlePath,hash,extension),response.arrayBuffer);
 } else {
  const path=candidate.value.split(/[?#]/)[0];
  const resolved=app.metadataCache.getFirstLinkpathDest(path,candidate.articlePath??'')??app.vault.getAbstractFileByPath(normalizePath(path));
  if(!(resolved instanceof TFile))throw new Error('Image not found in this vault.');file=resolved;
 }
 const page=isPdf(file.path)?pageOfLink(candidate.value):undefined,picture=page?pagePath(file.path,page):file.path;
 // A page can take seconds to read. Its tab opens at once, and says there when the page cannot be shown.
 if(!page){const size=await dimensions(app.vault.getResourcePath(file));if(!size.width||!size.height)throw new Error('Image dimensions could not be read.');}
 return {path:picture,...(originalUrl?{originalUrl}:{}),...(candidate.articlePath?{articlePath:candidate.articlePath}:{})};
}
