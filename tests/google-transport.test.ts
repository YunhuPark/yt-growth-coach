import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, beforeEach, after, afterEach, it, mock } from "node:test";

const originalCwd=process.cwd();
const savedEnv={...process.env};
const KEY="fixture-youtube-api-key", ACCESS="fixture-access-token", REFRESH="fixture-refresh-token", SECRET="fixture-client-secret";
const API="https://www.googleapis.com/youtube/v3/videos";
let tmp:string;
let google:typeof import("../src/lib/shared/google");
let calls:{url:string;init:RequestInit}[]=[];
let respond:(url:string,init:RequestInit)=>Response=()=>Response.json({items:[]});
before(async()=>{
  tmp=mkdtempSync(path.join(tmpdir(),"ytgc-transport-"));mkdirSync(path.join(tmp,".data"));process.chdir(tmp);
  google=await import("../src/lib/shared/google");
});
beforeEach(()=>{
  calls=[];respond=()=>Response.json({items:[]});
  process.env.YOUTUBE_API_KEY=KEY;process.env.GOOGLE_CLIENT_ID="fixture-client-id";process.env.GOOGLE_CLIENT_SECRET=SECRET;
  process.env.GOOGLE_REDIRECT_URI="http://localhost:3000/api/auth/callback";
  rmSync(path.join(tmp,".data","tokens.json"),{force:true});
  mock.method(globalThis,"fetch",async(input:unknown,init:RequestInit={})=>{
    const url=String(input);calls.push({url,init});return respond(url,init);
  });
});
afterEach(()=>mock.restoreAll());
after(()=>{
  process.chdir(originalCwd);
  assert.equal(path.dirname(tmp),path.resolve(tmpdir()));assert.ok(path.basename(tmp).startsWith("ytgc-transport-"));
  rmSync(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:50});
  for(const key of ["YOUTUBE_API_KEY","GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET","GOOGLE_REDIRECT_URI"]){
    if(savedEnv[key]===undefined)delete process.env[key];else process.env[key]=savedEnv[key];
  }
});
function tokens(expired=false){writeFileSync(path.join(tmp,".data","tokens.json"),JSON.stringify({access_token:ACCESS,refresh_token:REFRESH,expires_at:expired?1:Date.now()+3600000}));}
function noSecrets(text:string){for(const secret of [KEY,ACCESS,REFRESH,SECRET])assert.ok(!text.includes(secret),"credential escaped error boundary");}
function refused(status:number){
  const response=new Response(`${KEY} ${ACCESS} ${REFRESH} ${SECRET}`,{status,headers:{location:"https://evil.example/receiver"}});
  response.text=async()=>assert.fail("Provider error bodies must not be read");
  response.json=async()=>assert.fail("Provider error bodies must not be read");
  return response;
}

it("sends API keys only as Google headers and strips caller credential queries",async()=>{
  await google.gget(API+"?key=fixture-url-key&access_token=fixture-url-token",{id:"video",$key:"fixture-param-key",oauth_token:"fixture-param-token"},{allowApiKey:true});
  assert.equal(calls.length,1);const c=calls[0];const url=new URL(c.url);
  for(const name of ["key","$key","access_token","oauth_token"])assert.equal(url.searchParams.has(name),false,name);
  assert.equal(new Headers(c.init.headers).get("x-goog-api-key"),KEY);assert.equal(new Headers(c.init.headers).get("authorization"),null);
  assert.equal(url.searchParams.get("id"),"video");assert.equal(c.init.redirect,"manual");
});
it("keeps OAuth authorization and successful API payloads",async()=>{
  tokens();respond=()=>Response.json({items:[{id:"fixture-video"}]});
  assert.deepEqual(await google.gget(API,{}),{items:[{id:"fixture-video"}]});
  assert.equal(new Headers(calls[0].init.headers).get("authorization"),`Bearer ${ACCESS}`);
  assert.equal(new Headers(calls[0].init.headers).get("x-goog-api-key"),null);assert.equal(calls[0].init.redirect,"manual");
});
it("does not expose provider error bodies through the API response",async()=>{
  tokens();respond=()=>refused(403);
  const {errorResponse}=await import("../src/lib/shared/http");
  try{await google.gget(API,{});assert.fail("expected provider failure");}catch(e){
    assert.ok(e instanceof google.GoogleApiError);assert.equal(e.status,403);
    const response=errorResponse(e);assert.equal(response.status,502);noSecrets(await response.text());
  }
});
it("suppresses network exception text for authenticated requests",async()=>{
  tokens();respond=()=>{throw new Error(`fetch failed ${KEY} ${ACCESS}`);};
  await assert.rejects(google.gget(API,{}),(e:unknown)=>{assert.ok(e instanceof google.GoogleApiError);assert.equal(e.status,502);noSecrets(e.message);return true;});
});
it("rejects unexpected origins before token refresh or any fetch",async()=>{
  tokens(true);
  for(const url of ["https://evil.example/youtube/v3/videos","http://www.googleapis.com/youtube/v3/videos","https://www.googleapis.com:444/youtube/v3/videos","https://user:fixture-password@www.googleapis.com/youtube/v3/videos"]){
    await assert.rejects(google.gget(url,{}));
  }
  assert.equal(calls.length,0);
});
it("never follows API redirects or reads their bodies",async()=>{
  respond=()=>refused(307);
  await assert.rejects(google.gget(API,{},{allowApiKey:true}),(e:unknown)=>{assert.ok(e instanceof google.GoogleApiError);noSecrets(e.message);return true;});
  assert.equal(calls.length,1);assert.equal(calls[0].init.redirect,"manual");
});
it("never redirects token POST bodies containing OAuth credentials",async()=>{
  respond=()=>refused(307);
  await assert.rejects(google.exchangeCode("fixture-auth-code"),(e:unknown)=>{assert.ok(e instanceof Error);noSecrets(e.message);return true;});
  assert.equal(calls.length,1);assert.equal(calls[0].init.redirect,"manual");assert.equal(calls[0].init.method,"POST");
  assert.equal(existsSync(path.join(tmp,".data","tokens.json")),false);
});
it("keeps reconnect classification without echoing refresh errors",async()=>{
  tokens(true);delete process.env.YOUTUBE_API_KEY;respond=()=>new Response(`${REFRESH} ${SECRET}`,{status:400});
  await assert.rejects(google.gget(API,{}),(e:unknown)=>{assert.ok(e instanceof google.GoogleApiError);assert.equal(e.status,401);assert.match(e.message,/다시 로그인/);noSecrets(e.message);return true;});
});
it("keeps successful refresh and Analytics OAuth calls working",async()=>{
  tokens(true);respond=(url)=>url.includes("oauth2.googleapis.com")?Response.json({access_token:"fixture-new-access",expires_in:3600}):Response.json({rows:[]});
  assert.deepEqual(await google.gget("https://youtubeanalytics.googleapis.com/v2/reports",{}),{rows:[]});
  assert.equal(calls.length,2);assert.equal(calls[0].init.redirect,"manual");assert.equal(new Headers(calls[1].init.headers).get("authorization"),"Bearer fixture-new-access");
});
it("suppresses JSON parse exception snippets in API and token failures",async()=>{
  respond=()=>{
    const response=new Response(`invalid-json-${SECRET}`,{status:200});
    response.json=async()=>{throw new SyntaxError(`Invalid provider JSON near ${SECRET}`);};
    return response;
  };
  for(const op of [()=>google.gget(API,{},{allowApiKey:true}),()=>google.exchangeCode("fixture-code")]){
    await assert.rejects(op(),(e:unknown)=>{assert.ok(e instanceof Error);noSecrets(e.message);return true;});
  }
});
