import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { before, beforeEach, after, it } from "node:test";

const originalCwd=process.cwd();
const posix=process.platform!=="win32";
let tmp:string,dir:string;
let oldUmask:number;
let store:typeof import("../src/lib/shared/store");
const fixture={access_token:"synthetic-access",refresh_token:"synthetic-refresh",expires_at:1234};
before(async()=>{
 tmp=await fs.mkdtemp(path.join(os.tmpdir(),"ytgc-private-json-"));dir=path.join(tmp,".data");process.chdir(tmp);
 oldUmask=process.umask(0);store=await import("../src/lib/shared/store");
});
beforeEach(async()=>{
 assert.equal(path.dirname(dir),tmp);
 await fs.rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:50});
 await fs.rm(path.join(tmp,"outside"),{recursive:true,force:true,maxRetries:3,retryDelay:50});
});
after(async()=>{
 process.umask(oldUmask);process.chdir(originalCwd);
 assert.equal(path.dirname(tmp),path.resolve(os.tmpdir()));assert.ok(path.basename(tmp).startsWith("ytgc-private-json-"));
 await fs.rm(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:50});
});
const mode=async(p:string)=>(await fs.stat(p)).mode&0o777;
async function legacy(){
 await fs.mkdir(dir,{mode:0o777});await fs.chmod(dir,0o777);
 const file=path.join(dir,"tokens.json");await fs.writeFile(file,JSON.stringify(fixture),{mode:0o666});await fs.chmod(file,0o666);return file;
}
async function outside(){
 const folder=path.join(tmp,"outside");await fs.mkdir(folder,{mode:0o755});const file=path.join(folder,"tokens.json");await fs.writeFile(file,JSON.stringify(fixture),{mode:0o644});return {folder,file};
}
it("new POSIX storage is owner-only even with a permissive umask",{skip:!posix},async()=>{
 await store.saveTokens(fixture);assert.equal(await mode(dir),0o700);assert.equal(await mode(path.join(dir,"tokens.json")),0o600);
});
it("legacy token reads tighten permissions without changing bytes",{skip:!posix},async()=>{
 const file=await legacy();const bytes=await fs.readFile(file);assert.deepEqual(await store.loadTokens(),fixture);
 assert.equal(await mode(dir),0o700);assert.equal(await mode(file),0o600);assert.deepEqual(await fs.readFile(file),bytes);
});
it("legacy token writes tighten directory and existing file permissions",{skip:!posix},async()=>{
 const file=await legacy();await store.saveTokens({...fixture,expires_at:5678});assert.equal(await mode(dir),0o700);assert.equal(await mode(file),0o600);assert.equal((await store.loadTokens())?.expires_at,5678);
});
it("managed reads refuse a symlink directory without changing outside modes",{skip:!posix},async()=>{
 const target=await outside();await fs.symlink(target.folder,dir,"dir");assert.equal(await store.loadTokens(),null);assert.equal(await mode(target.folder),0o755);assert.equal(await mode(target.file),0o644);
});
it("managed writes refuse a symlink directory without overwriting outside tokens",{skip:!posix},async()=>{
 const target=await outside();await fs.symlink(target.folder,dir,"dir");const bytes=await fs.readFile(target.file);
 await assert.rejects(store.saveTokens({...fixture,expires_at:9999}));assert.deepEqual(await fs.readFile(target.file),bytes);assert.equal(await mode(target.folder),0o755);
});
it("managed reads and writes refuse a symlink file without modifying its target",{skip:!posix},async()=>{
 const target=await outside();await fs.mkdir(dir,{mode:0o700});await fs.symlink(target.file,path.join(dir,"tokens.json"));const bytes=await fs.readFile(target.file);
 assert.equal(await store.loadTokens(),null);await assert.rejects(store.saveTokens({...fixture,expires_at:9999}));assert.deepEqual(await fs.readFile(target.file),bytes);assert.equal(await mode(target.file),0o644);
});
it("logout refuses a symlink data directory without deleting outside tokens",{skip:!posix},async()=>{
 const target=await outside();await fs.symlink(target.folder,dir,"dir");await assert.rejects(store.clearTokens());assert.deepEqual(JSON.parse(await fs.readFile(target.file,"utf8")),fixture);
});
it("managed hardlinks cannot chmod or overwrite an outside inode",{skip:!posix},async()=>{
 const target=await outside();await fs.mkdir(dir,{mode:0o700});await fs.link(target.file,path.join(dir,"tokens.json"));const bytes=await fs.readFile(target.file);
 assert.equal(await store.loadTokens(),null);await assert.rejects(store.saveTokens({...fixture,expires_at:9999}));assert.deepEqual(await fs.readFile(target.file),bytes);assert.equal(await mode(target.file),0o644);
});
it("keeps token/settings roundtrip and logout behavior",async()=>{
 await store.saveTokens(fixture);assert.deepEqual(await store.loadTokens(),fixture);
 const settings={...store.DEFAULT_SETTINGS,keywords:["synthetic"],weekly:{enabled:false,day:2,hour:10}};
 await store.saveSettings(settings);assert.deepEqual(await store.loadSettings(),settings);await store.clearTokens();assert.equal(await store.loadTokens(),null);
});
it("missing reads and repeated logout keep existing empty-state behavior",async()=>{
 assert.equal(await store.loadTokens(),null);assert.deepEqual(await store.loadSettings(),store.DEFAULT_SETTINGS);await store.clearTokens();await store.clearTokens();
});
it("serialization failures preserve existing token bytes",async()=>{
 await store.saveTokens(fixture);const file=path.join(dir,"tokens.json"),bytes=await fs.readFile(file);
 const circular:Record<string,unknown>={};circular.self=circular;
 await assert.rejects(store.saveTokens(circular as never));assert.deepEqual(await fs.readFile(file),bytes);
});
