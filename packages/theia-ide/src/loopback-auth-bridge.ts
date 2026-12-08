import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import type { Duplex } from "node:stream";

const THEIA_TOKEN_COOKIE_NAME = "theia-connection-token";
export const THEIA_EMBED_QUERY_PARAM = "gaolda_embed";
export const THEIA_EMBED_HEADER_NAME = "x-gaolda-embed";
const THEIA_EMBED_COOKIE_NAME = "gaolda-theia-embed";

const FRAME_ANCESTORS_CSP =
  "frame-ancestors 'self' http://localhost:* http://127.0.0.1:* tauri://localhost http://tauri.localhost https://tauri.localhost";

const SAFE_PUBLIC_ASSET_PATH_RE =
  /^\/(?:[A-Za-z0-9._@-]+\/)*[A-Za-z0-9._@-]+\.(?:js|mjs|cjs|css|woff2?|ttf|otf|eot|svg|png|jpe?g|gif|ico|wasm)$/i;
const SAFE_WEBVIEW_BOOTSTRAP_PATHS = new Set<string>([
  "/webview/main.js",
  "/webview/host.js",
  "/webview/service-worker.js",
]);
const SAFE_HOSTED_PLUGIN_MEDIA_RE =
  /^\/hostedPlugin\/(?:[A-Za-z0-9._@%-]+\/)*[A-Za-z0-9._@%-]+\.(?:svg|png|jpe?g|gif|ico|webp|woff2?|ttf|otf|eot)$/i;
const PROTECTED_PATH_PREFIXES = [
  "/services",
  "/socket.io",
  "/file",
  "/webview",
  "/mini-browser",
  "/hostedPlugin",
  "/endpoints",
  "/api",
] as const;

const THEIA_WORKBENCH_POLISH_STYLE = `<style id="gaolda-antigravity-polish">
#theia-right-content-panel.theia-mod-collapsed,
#theia-right-content-panel.theia-mod-collapsed > .lm-Panel,
#theia-right-content-panel.theia-mod-collapsed .theia-app-sidebar-container,
#theia-right-content-panel.theia-mod-collapsed .lm-TabBar.theia-app-right,
#theia-right-content-panel.theia-mod-collapsed .theia-sidebar-menu,
#theia-right-content-panel.lm-mod-hidden {
  min-width: 0 !important;
  max-width: 0.001px !important;
  width: 0 !important;
  padding: 0 !important;
  margin: 0 !important;
  border: 0 !important;
  overflow: hidden !important;
}
#theia-right-content-panel.theia-mod-collapsed,
#theia-left-right-split-panel > .lm-SplitPanel-handle.sash-hidden {
  display: none !important;
  min-width: 0 !important;
  max-width: 0.001px !important;
  width: 0 !important;
  pointer-events: none !important;
}
.theia-FileTree .theia-TreeNode {
  height: 22px !important;
  line-height: 22px !important;
  font-size: 13px !important;
}
.lm-TabBar.theia-app-centers .lm-TabBar-tab.lm-mod-closable.theia-mod-dirty > .lm-TabBar-tabCloseIcon,
.lm-TabBar.theia-app-centers .lm-TabBar-tab.theia-mod-pinned.theia-mod-dirty > .lm-TabBar-tabCloseIcon {
  display: inline-block !important;
  opacity: 1 !important;
  color: #ECEEF2 !important;
}
.lm-TabBar.theia-app-centers .lm-TabBar-tab.lm-mod-closable.theia-mod-dirty > .lm-TabBar-tabCloseIcon:before {
  content: "\\ea71" !important;
}
.lm-TabBar.theia-app-centers .lm-TabBar-tab.lm-mod-closable.theia-mod-dirty > .lm-TabBar-tabCloseIcon:hover:before {
  content: "\\ea76" !important;
}
</style>
<script id="gaolda-antigravity-polish-layout">
(function () {
  var rafId = 0;
  var retries = 0;
  function syncLayout() {
    rafId = 0;
    var split = document.getElementById("theia-left-right-split-panel");
    var center = document.getElementById("theia-bottom-split-panel");
    var right = document.getElementById("theia-right-content-panel");
    if (!split || !center || !right) return;
    if (!right.classList.contains("theia-mod-collapsed")) return;
    var gap = split.clientWidth - (center.offsetLeft + center.offsetWidth);
    if (gap > 2 && retries < 6) {
      retries += 1;
      window.dispatchEvent(new Event("resize"));
    }
  }
  function scheduleSync() {
    if (rafId) return;
    rafId = requestAnimationFrame(syncLayout);
  }
  var rootObserver = new MutationObserver(function () {
    var right = document.getElementById("theia-right-content-panel");
    if (!right) return;
    rootObserver.disconnect();
    var classObserver = new MutationObserver(function () {
      retries = 0;
      scheduleSync();
    });
    classObserver.observe(right, { attributes: true, attributeFilter: ["class"] });
    scheduleSync();
  });
  rootObserver.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("load", function () {
    retries = 0;
    scheduleSync();
  });
})();
</script>`;

/**
 * Constant-time verification for Gaolda's per-launch 256-bit Theia embed secret.
 */
export function verifyTheiaEmbedSecret(
  presented: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  if (!presented || !expected || expected.length < 32) {
    return false;
  }
  const actualBuf = Buffer.from(presented, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (actualBuf.byteLength !== expectedBuf.byteLength) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Extracts `theia-connection-token` value from one or more `Set-Cookie` headers.
 */
export function extractTheiaConnectionToken(
  setCookieHeaders: readonly string[] | string | undefined,
): string | null {
  if (!setCookieHeaders) {
    return null;
  }
  const list = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  for (const raw of list) {
    const firstPart = raw.split(";", 1)[0]?.trim() ?? "";
    const prefix = `${THEIA_TOKEN_COOKIE_NAME}=`;
    if (firstPart.startsWith(prefix)) {
      const value = firstPart.slice(prefix.length).trim();
      if (value.length > 0) {
        return value;
      }
    }
  }
  return null;
}

function getHeaderString(req: http.IncomingMessage, name: string): string | undefined {
  const val = req.headers[name];
  if (typeof val === "string") return val;
  if (Array.isArray(val)) return val[0];
  return undefined;
}

function extractCookieValue(cookieHeader: string | undefined, cookieName: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === cookieName) {
      return part.slice(eq + 1).trim();
    }
  }
  return null;
}

function extractPresentedEmbedSecret(req: http.IncomingMessage, parsedUrl: URL): string | null {
  const fromHeader = getHeaderString(req, THEIA_EMBED_HEADER_NAME);
  if (fromHeader) return fromHeader;
  const fromQuery = parsedUrl.searchParams.get(THEIA_EMBED_QUERY_PARAM);
  if (fromQuery) return fromQuery;
  return extractCookieValue(getHeaderString(req, "cookie"), THEIA_EMBED_COOKIE_NAME);
}

function stripEmbedParamRaw(rawUrl: string): string {
  const qIndex = rawUrl.indexOf("?");
  if (qIndex === -1 || !rawUrl.includes(`${THEIA_EMBED_QUERY_PARAM}=`)) {
    return rawUrl;
  }
  const pathname = rawUrl.slice(0, qIndex);
  const query = rawUrl.slice(qIndex + 1);
  const kept = query
    .split("&")
    .filter((part) => part.length > 0 && !part.startsWith(`${THEIA_EMBED_QUERY_PARAM}=`));
  return kept.length > 0 ? `${pathname}?${kept.join("&")}` : pathname;
}

function isReadOnlyStaticAssetRequest(req: http.IncomingMessage, pathname: string): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return false;
  }
  let decodedPath = pathname;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (pathname.includes("..") || decodedPath.includes("..") || decodedPath.includes("\\")) {
    return false;
  }
  // Allow Eclipse Theia's 3 static read-only webview bootstrap scripts (needed when WKWebView
  // drops cross-site cookies for serviceWorker.register / <script> inside /webview/index.html).
  if (SAFE_WEBVIEW_BOOTSTRAP_PATHS.has(pathname)) {
    return true;
  }
  // Allow strictly read-only extension icons/fonts (SVG/PNG/WOFF) so Activity Bar & Marketplace
  // icons render cleanly in cross-scheme iframes without exposing JS/JSON/code assets.
  if (SAFE_HOSTED_PLUGIN_MEDIA_RE.test(pathname)) {
    return true;
  }
  for (const prefix of PROTECTED_PATH_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return false;
    }
  }
  return SAFE_PUBLIC_ASSET_PATH_RE.test(pathname);
}

function isAllowedBridgeOrigin(originHeader: string | undefined, bridgePort: number): boolean {
  if (!originHeader) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:") {
    return false;
  }
  return parsed.host === `127.0.0.1:${bridgePort}` || parsed.host === `localhost:${bridgePort}`;
}

function mergeCookieHeader(
  existingCookie: string | undefined,
  tokenValue: string | null,
): string | undefined {
  const filtered = (existingCookie ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter(
      (part) =>
        part.length > 0 &&
        !part.startsWith(`${THEIA_TOKEN_COOKIE_NAME}=`) &&
        !part.startsWith(`${THEIA_EMBED_COOKIE_NAME}=`),
    );
  if (tokenValue) {
    filtered.push(`${THEIA_TOKEN_COOKIE_NAME}=${tokenValue}`);
  }
  return filtered.length > 0 ? filtered.join("; ") : undefined;
}

function stripTheiaTokenSetCookies(
  setCookies: string | string[] | undefined,
): string[] | undefined {
  if (!setCookies) {
    return undefined;
  }
  const list = Array.isArray(setCookies) ? setCookies : [setCookies];
  const kept = list.filter((raw) => !raw.trim().startsWith(`${THEIA_TOKEN_COOKIE_NAME}=`));
  return kept.length > 0 ? kept : undefined;
}

function buildTheiaEmbedBootstrapScript(): string {
  const paramJson = JSON.stringify(THEIA_EMBED_QUERY_PARAM);
  const headerJson = JSON.stringify(THEIA_EMBED_HEADER_NAME);
  return `<script>(function(){try{var cur=new URL(window.location.href);var secret=cur.searchParams.get(${paramJson})||window.sessionStorage.getItem("__gaolda_theia_embed")||"";if(!secret)return;try{window.sessionStorage.setItem("__gaolda_theia_embed",secret);}catch(_){}if(cur.searchParams.has(${paramJson})){cur.searchParams.delete(${paramJson});window.history.replaceState(null,"",cur.pathname+cur.search+cur.hash);}var addEmbed=function(raw){if(typeof raw!=="string"||!raw.trim())return raw;try{var u=new URL(raw,window.location.href);if(u.origin===window.location.origin&&!u.searchParams.has(${paramJson})){u.searchParams.set(${paramJson},secret);return u.toString();}}catch(_){}return raw;};var iframeProto=window.HTMLIFrameElement&&window.HTMLIFrameElement.prototype;if(iframeProto){var origSetAttr=iframeProto.setAttribute;if(origSetAttr){iframeProto.setAttribute=function(name,val){if(typeof name==="string"&&name.toLowerCase()==="src"){val=addEmbed(val);}return origSetAttr.call(this,name,val);};}var srcDesc=Object.getOwnPropertyDescriptor(iframeProto,"src");if(srcDesc&&srcDesc.set){Object.defineProperty(iframeProto,"src",{configurable:true,enumerable:srcDesc.enumerable,get:srcDesc.get,set:function(val){return srcDesc.set.call(this,addEmbed(val));}});}}var origFetch=window.fetch&&window.fetch.bind(window);if(origFetch){window.fetch=function(input,init){try{var u=typeof input==="string"?new URL(input,window.location.origin):(input instanceof URL?input:new URL(input.url,window.location.origin));if(u.origin===window.location.origin){var nextInit=Object.assign({},init||{});var hdrs=new Headers(nextInit.headers||(typeof input!=="string"&&!(input instanceof URL)?input.headers:undefined));hdrs.set(${headerJson},secret);nextInit.headers=hdrs;return origFetch(input,nextInit);}}catch(_){}return origFetch(input,init);};}var XHR=window.XMLHttpRequest;if(XHR&&XHR.prototype){var origOpen=XHR.prototype.open;var origSend=XHR.prototype.send;XHR.prototype.open=function(m,url){this.__gaoldaSameOrigin=false;try{var u=new URL(String(url),window.location.origin);if(u.origin===window.location.origin){this.__gaoldaSameOrigin=true;}}catch(_){}return origOpen.apply(this,arguments);};XHR.prototype.send=function(){if(this.__gaoldaSameOrigin){try{this.setRequestHeader(${headerJson},secret);}catch(_){}}return origSend.apply(this,arguments);};}var OrigWS=window.WebSocket;if(OrigWS){var PatchedWS=function(url,protocols){var finalUrl=url;try{var wu=new URL(String(url),window.location.origin.replace(/^http/,"ws"));if(wu.host===window.location.host&&!wu.searchParams.has(${paramJson})){wu.searchParams.set(${paramJson},secret);finalUrl=wu.toString();}}catch(_){}return protocols!==undefined?new OrigWS(finalUrl,protocols):new OrigWS(finalUrl);};PatchedWS.prototype=OrigWS.prototype;PatchedWS.CONNECTING=OrigWS.CONNECTING;PatchedWS.OPEN=OrigWS.OPEN;PatchedWS.CLOSING=OrigWS.CLOSING;PatchedWS.CLOSED=OrigWS.CLOSED;window.WebSocket=PatchedWS;}if(window.location.pathname.indexOf("/webview")===0&&window.location.pathname!=="/webview/fake.html"){var pendingRes=new Map();var relayCache=new Map();window.addEventListener("message",function(ev){if(ev.source!==window.parent||!ev.data||ev.data.channel!=="did-load-resource")return;var a=ev.data.args;if(!a||typeof a.path!=="string")return;var key=a.query?(a.path+"?"+a.query):a.path;var waiters=pendingRes.get(key);if(!waiters)return;pendingRes.delete(key);for(var wi=0;wi<waiters.length;wi++){waiters[wi](a);}});var loadResourceViaParent=function(host,resPath,query){var key=query?(resPath+"?"+query):resPath;return new Promise(function(resolve){var list=pendingRes.get(key);if(!list){list=[];pendingRes.set(key,list);host.postMessage("load-resource",{path:resPath,query:query||""});}list.push(resolve);setTimeout(function(){var curList=pendingRes.get(key);if(curList){pendingRes.delete(key);for(var wi=0;wi<curList.length;wi++){curList[wi]({status:408});}}},5000);});};var resolveLocalRelayOrigin=function(rawUrl){try{var u=new URL(rawUrl,window.location.href);if(u.protocol!=="http:")return Promise.resolve(null);var hn=u.hostname.toLowerCase();if(hn!=="127.0.0.1"&&hn!=="localhost"&&hn!=="::1"&&hn!=="[::1]")return Promise.resolve(null);if(u.port===window.location.port||!u.port)return Promise.resolve(null);var cached=relayCache.get(u.origin);if(cached)return cached;var p=origFetch("/__gaolda_local_relay",{method:"POST",headers:{"content-type":"application/json",${headerJson}:secret},body:JSON.stringify({targetUrl:u.origin})}).then(function(r){return r.ok?r.json():null;}).then(function(j){return j&&typeof j.relayOrigin==="string"?j.relayOrigin:null;}).catch(function(){return null;});relayCache.set(u.origin,p);return p;}catch(_){return Promise.resolve(null);}};window.addEventListener("message",function(ev){var d=ev.data;if(!d||typeof d!=="object"||d.channel!=="gaolda:relay-origin"||typeof d.key!=="string"||typeof d.targetUrl!=="string")return;try{if(!ev.source||ev.source.parent!==window)return;}catch(_){return;}resolveLocalRelayOrigin(d.targetUrl).then(function(ro){try{ev.source.postMessage({channel:"gaolda:relay-origin",key:d.key,relayOrigin:ro},ev.origin&&ev.origin!=="null"?ev.origin:"*");}catch(_){}});});var relayGuardMain=function(snapshot){if(window.__gaoldaRelayGuard)return;window.__gaoldaRelayGuard=true;var origFetchAuth=window.fetch&&window.fetch.bind(window);if(origFetchAuth){window.fetch=function(input,init){try{var u=typeof input==="string"?new URL(input,window.location.origin):(input instanceof URL?input:new URL(input.url,window.location.origin));if(u.origin===window.location.origin&&(u.pathname==="/auth"||u.pathname==="/auth/mint")&&(!init||init.method==="POST"||init.method==="post")){return origFetchAuth(input,init).then(function(r){var ct=r.headers.get("content-type")||"";if(ct.includes("application/json")){var cloned=r.clone();return cloned.json().then(function(j){if(j&&j.sessionToken){try{var k;(k=window).__APP_CONFIG__??(k.__APP_CONFIG__={});k.csrfToken=j.sessionToken;}catch(_){}}return r;});}return r;});}}catch(_){}return origFetchAuth(input,init);};}snapshot=snapshot||{};var relayed={};var requests={};var pending={};var seq=0;var isLoopback=function(hn){return hn==="127.0.0.1"||hn==="localhost"||hn==="::1"||hn==="[::1]";};var has=function(obj,key){return Object.prototype.hasOwnProperty.call(obj,key);};var resolveRelay=function(origin){if(has(snapshot,origin))return Promise.resolve(snapshot[origin]);if(has(requests,origin))return requests[origin];var promise=new Promise(function(resolve){var key="r"+(++seq)+"-"+Math.random().toString(36).slice(2);var done=function(ro){if(!has(pending,key))return;delete pending[key];resolve(typeof ro==="string"&&ro?ro:null);};pending[key]=done;try{window.parent.postMessage({channel:"gaolda:relay-origin",key:key,targetUrl:origin},"*");}catch(_){done(null);return;}setTimeout(function(){done(null);},4000);});requests[origin]=promise;return promise;};var shouldRelay=function(u){if(u.protocol!=="http:"||!u.port||!isLoopback(u.hostname.toLowerCase())||u.port===window.location.port)return false;if(has(snapshot,u.origin))return true;if(has(relayed,u.origin))return false;for(var k in snapshot){if(has(snapshot,k)&&snapshot[k]===u.origin)return false;}return true;};var transform=function(raw,apply){var s;try{s=typeof raw==="string"?raw:(raw==null?"":String(raw));}catch(_){return false;}if(!s)return false;var u;try{u=new URL(s,window.location.href);}catch(_){return false;}if(!shouldRelay(u))return false;var suffix=u.pathname+u.search+u.hash;resolveRelay(u.origin).then(function(ro){if(!ro){apply(s);return;}relayed[ro]=true;apply(ro+suffix);});return true;};var proto=window.HTMLIFrameElement&&window.HTMLIFrameElement.prototype;if(proto){var origSetAttribute=proto.setAttribute;if(origSetAttribute){proto.setAttribute=function(name,val){var el=this;if(typeof name==="string"&&name.toLowerCase()==="src"&&transform(val,function(next){origSetAttribute.call(el,"src",next);}))return;return origSetAttribute.apply(this,arguments);};}var desc=Object.getOwnPropertyDescriptor(proto,"src");if(desc&&desc.set){Object.defineProperty(proto,"src",{configurable:true,enumerable:desc.enumerable,get:desc.get,set:function(val){var el=this;if(transform(val,function(next){desc.set.call(el,next);}))return;return desc.set.call(el,val);}});}}var sweep=function(){try{var list=document.querySelectorAll("iframe[src]");for(var i=0;i<list.length;i++){var el=list[i];if(el.__gaoldaRelayDone)continue;var raw=el.getAttribute("src");if(!raw)continue;if(transform(raw,function(next){if(next!==raw)el.setAttribute("src",next);}))el.__gaoldaRelayDone=true;}}catch(_){}};if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",sweep);else sweep();try{if(typeof MutationObserver!=="undefined"&&document.documentElement)new MutationObserver(sweep).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:["src"]});}catch(_){}};var buildRelayGuard=function(snapshot){try{return "("+relayGuardMain.toString()+")(Object.freeze("+JSON.stringify(snapshot||{})+"))";}catch(_){return "";}};var appendBlobCsp=function(doc){var meta=doc.querySelector('meta[http-equiv="Content-Security-Policy"]');if(!meta)return;var content=meta.getAttribute("content")||"";if(!content)return;var dirs=["script-src","style-src","img-src","font-src"];for(var di=0;di<dirs.length;di++){var dName=dirs[di];var re=new RegExp("(^|;)\\\\s*"+dName+"\\\\b([^;]*)","i");if(re.test(content)){content=content.replace(re,function(m,p1,rest){return /\\bblob:/i.test(rest)?m:(p1+" "+dName+rest+" blob:");});}}meta.setAttribute("content",content);};var prepareWebviewContents=async function(host,rawHtml){if(typeof rawHtml!=="string"||!rawHtml)return rawHtml;var doc=new DOMParser().parseFromString(rawHtml,"text/html");var changed=false;if(window.__gaoldaSwUnavailable){var resBase="/webview/theia-resource/";var els=[].slice.call(doc.querySelectorAll("img[src]"));var tasks=[];for(var ei=0;ei<els.length;ei++){(function(el){var attr=el.tagName==="LINK"?"href":"src";var val=el[attr];if(!val)return;var u;try{u=new URL(val,window.location.href);}catch(_){return;}if(u.origin!==window.location.origin||u.pathname.indexOf(resBase)!==0)return;var resPath="/"+u.pathname.slice(resBase.length);var query=u.search?u.search.slice(1):"";tasks.push(loadResourceViaParent(host,resPath,query).then(function(entry){if(!entry||entry.status!==200||!entry.data)return;var bytes=entry.data instanceof Uint8Array?entry.data:(entry.data.buffer?new Uint8Array(entry.data.buffer):new Uint8Array(entry.data));var blobUrl=URL.createObjectURL(new Blob([bytes],{type:entry.mime||"application/octet-stream"}));el.setAttribute(attr,blobUrl);changed=true;}));})(els[ei]);}if(tasks.length>0){await Promise.all(tasks);appendBlobCsp(doc);}}var iframes=[].slice.call(doc.querySelectorAll("iframe[src]"));var relaySnapshot={};if(iframes.length>0){var relayResults=await Promise.all(iframes.map(function(ifr){var rawSrc=ifr.getAttribute("src")||"";return resolveLocalRelayOrigin(rawSrc).then(function(ro){return{ifr:ifr,ro:ro,rawSrc:rawSrc};});}));for(var ri=0;ri<relayResults.length;ri++){var item=relayResults[ri];if(item.ro){try{var ru2=new URL(item.rawSrc,window.location.href);relaySnapshot[ru2.origin]=item.ro;item.ifr.setAttribute("src",item.ro+ru2.pathname+ru2.search+ru2.hash);changed=true;}catch(_){}}}}var guard=buildRelayGuard(relaySnapshot);if(iframes.length>0&&guard){var guardEl=doc.createElement("script");guardEl.textContent=guard;var nonceEl=doc.querySelector("script[nonce]");var nonceVal=nonceEl&&nonceEl.getAttribute("nonce");if(nonceVal)guardEl.setAttribute("nonce",nonceVal);var cspMeta=doc.querySelector('meta[http-equiv="Content-Security-Policy"]');if(cspMeta&&cspMeta.parentNode)cspMeta.parentNode.insertBefore(guardEl,cspMeta.nextSibling);else if(doc.head)doc.head.insertBefore(guardEl,doc.head.firstChild);else if(doc.documentElement)doc.documentElement.insertBefore(guardEl,doc.documentElement.firstChild);changed=true;}return changed?("<!DOCTYPE html>\\n"+doc.documentElement.outerHTML):rawHtml;};var origCreateMgr;Object.defineProperty(window,"createWebviewManager",{configurable:true,enumerable:true,get:function(){return origCreateMgr;},set:function(fn){if(typeof fn!=="function"){origCreateMgr=fn;return;}origCreateMgr=function(host){var swCheck=Promise.resolve(host&&host.ready).then(function(){try{if(!navigator.serviceWorker||!navigator.serviceWorker.controller){window.__gaoldaSwUnavailable=true;}}catch(_){window.__gaoldaSwUnavailable=true;}}).catch(function(){window.__gaoldaSwUnavailable=true;});var swFallback=new Promise(function(resolve){setTimeout(function(){window.__gaoldaSwUnavailable=true;resolve();},900);});var wrappedReady=Promise.race([swCheck,swFallback]).then(function(){try{if(!navigator.serviceWorker||!navigator.serviceWorker.controller){window.__gaoldaSwUnavailable=true;}}catch(_){window.__gaoldaSwUnavailable=true;}});var wrappedHost=Object.assign({},host,{ready:wrappedReady,onMessage:function(channel,handler){if(channel==="content"&&typeof handler==="function"){return host.onMessage(channel,async function(ev,data){if(data&&typeof data.contents==="string"){try{data=Object.assign({},data,{contents:await prepareWebviewContents(host,data.contents)});}catch(_){}}return handler(ev,data);});}return host.onMessage(channel,handler);}});var mgr=fn(wrappedHost);return mgr;};}});}var parentOrigin=null;try{if(document.referrer){var ru=new URL(document.referrer);var h=ru.hostname.toLowerCase();if((ru.protocol==="tauri:"&&h==="localhost")||((ru.protocol==="http:"||ru.protocol==="https:")&&(h==="localhost"||h==="127.0.0.1"||h==="tauri.localhost"||h==="[::1]"||h==="::1"))){parentOrigin=ru.origin;}}}catch(_){}if(parentOrigin&&window.parent&&window.parent!==window){var origWinOpen=window.open&&window.open.bind(window);window.open=function(url,target,features){try{if(typeof url==="string"&&url.trim()){var ou=new URL(url,window.location.href);var isExt=(ou.protocol==="https:"||ou.protocol==="http:"||ou.protocol==="mailto:")&&ou.origin!==window.location.origin;if(isExt){window.parent.postMessage({type:"gaolda:open-external",url:ou.toString()},parentOrigin);return null;}}}catch(_){}return origWinOpen?origWinOpen(url,target,features):null;};var isMac=/mac/i.test(navigator.platform||navigator.userAgent||"");var clickLuminoTab=function(el){if(!el)return false;var r=el.getBoundingClientRect();var opts={bubbles:true,cancelable:true,view:window,button:0,buttons:1,clientX:r.left+r.width/2,clientY:r.top+r.height/2};el.dispatchEvent(new MouseEvent("mousedown",opts));el.dispatchEvent(new MouseEvent("mouseup",Object.assign({},opts,{buttons:0})));el.dispatchEvent(new MouseEvent("click",Object.assign({},opts,{buttons:0})));return true;};var isPanelOpen=function(id,axis){var el=document.getElementById(id);if(!el)return false;if(el.classList.contains("lm-mod-hidden")||el.classList.contains("p-mod-hidden"))return false;var r=el.getBoundingClientRect();return axis==="w"?r.width>16:r.height>16;};var lastLeftState=null;var lastBottomState=null;var reportLayout=function(){var lo=isPanelOpen("theia-left-content-panel","w");var bo=isPanelOpen("theia-bottom-content-panel","h");if(lo!==lastLeftState||bo!==lastBottomState){lastLeftState=lo;lastBottomState=bo;window.parent.postMessage({type:"gaolda:theia-layout",leftOpen:lo,bottomOpen:bo},parentOrigin);}};if(window.location.pathname==="/"){var layoutTimer=null;var scheduleReport=function(){if(layoutTimer)clearTimeout(layoutTimer);layoutTimer=setTimeout(reportLayout,80);};window.addEventListener("load",function(){scheduleReport();setTimeout(reportLayout,1500);setTimeout(reportLayout,3500);if(typeof MutationObserver!=="undefined"&&document.body){var obs=new MutationObserver(scheduleReport);obs.observe(document.body,{attributes:true,subtree:true,attributeFilter:["class","style"]});}});window.addEventListener("message",function(ev){if(ev.origin!==parentOrigin||ev.source!==window.parent)return;var d=ev.data;if(!d||typeof d!=="object")return;var getCmdReg=function(){if(window.__gaoldaCmdReg)return window.__gaoldaCmdReg;try{var ct=window.theia&&window.theia.container;var mp=ct&&ct._bindingDictionary&&ct._bindingDictionary._map;if(mp&&typeof mp.forEach==="function"){mp.forEach(function(bs){if(window.__gaoldaCmdReg||!Array.isArray(bs))return;for(var bi=0;bi<bs.length;bi++){try{var cc=bs[bi]&&bs[bi].cache;if(cc&&typeof cc==="object"&&Object.prototype.hasOwnProperty.call(cc,"_commands")&&Object.prototype.hasOwnProperty.call(cc,"_handlers")&&cc._aliases instanceof Map&&typeof cc.executeCommand==="function"&&typeof cc.getCommand==="function"&&typeof cc.__gaoldaProbe==="undefined"){window.__gaoldaCmdReg=cc;return;}}catch(_){}}});}}catch(_){}return window.__gaoldaCmdReg||null;};if((d.type==="gaolda:theia-command"&&typeof d.commandId==="string")||(d.type==="gaolda:command"&&d.command==="save")){var cmdId=d.type==="gaolda:command"?"core.save":d.commandId;var reg=getCmdReg();if(reg){var cands=[cmdId];if(Array.isArray(d.fallbackCommandIds)){for(var ci=0;ci<d.fallbackCommandIds.length;ci++){if(typeof d.fallbackCommandIds[ci]==="string")cands.push(d.fallbackCommandIds[ci]);}}var chosen=null;for(var cj=0;cj<cands.length;cj++){if(reg.getCommand(cands[cj])&&(typeof reg.isEnabled!=="function"||reg.isEnabled(cands[cj]))){chosen=cands[cj];break;}}if(!chosen){for(var ck=0;ck<cands.length;ck++){if(reg.getCommand(cands[ck])){chosen=cands[ck];break;}}}if(chosen){Promise.resolve(reg.executeCommand(chosen)).catch(function(){});setTimeout(reportLayout,160);}}else if(d.type==="gaolda:command"){var tgtSave=document.activeElement||document.body||document;tgtSave.dispatchEvent(new KeyboardEvent("keydown",{key:"s",code:"KeyS",keyCode:83,which:83,ctrlKey:!isMac,metaKey:isMac,bubbles:true,cancelable:true}));}return;}if(d.type!=="gaolda:theia-action")return;if(d.action==="toggle-left-sidebar"){var leftOpen=isPanelOpen("theia-left-content-panel","w");var bar=document.querySelector(".theia-app-left .lm-TabBar, .theia-app-left .p-TabBar");if(!bar)return;var active=bar.querySelector(".lm-TabBar-tab.lm-mod-current, .p-TabBar-tab.p-mod-current");if(leftOpen&&active){if(active.id)window.__gaoldaLastLeftTabId=active.id;clickLuminoTab(active);}else{var target=(window.__gaoldaLastLeftTabId&&document.getElementById(window.__gaoldaLastLeftTabId))||active||bar.querySelector(".lm-TabBar-tab, .p-TabBar-tab");clickLuminoTab(target);}setTimeout(reportLayout,120);}else if(d.action==="toggle-bottom-panel"){var bReg=getCmdReg();if(bReg&&bReg.getCommand("core.toggle.bottom.panel")){Promise.resolve(bReg.executeCommand("core.toggle.bottom.panel")).catch(function(){});setTimeout(reportLayout,150);return;}var wasOpen=isPanelOpen("theia-bottom-content-panel","h");var tgt=document.activeElement||document.body||document;tgt.dispatchEvent(new KeyboardEvent("keydown",{key:"j",code:"KeyJ",keyCode:74,which:74,metaKey:isMac,ctrlKey:!isMac,bubbles:true,cancelable:true}));setTimeout(function(){if(!wasOpen&&!isPanelOpen("theia-bottom-content-panel","h")){var t2=document.activeElement||document.body||document;t2.dispatchEvent(new KeyboardEvent("keydown",{key:"\x60",code:"Backquote",keyCode:192,which:192,ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}));}setTimeout(reportLayout,150);},140);}else if(d.action==="focus-extensions"){var extTab=document.getElementById("shell-tab-vsx-extensions-view-container")||document.querySelector("[id*=extensions][class*=TabBar-tab]");if(extTab)clickLuminoTab(extTab);setTimeout(reportLayout,120);}});}window.addEventListener("keydown",function(e){if(!(e.metaKey||e.ctrlKey))return;var k=String(e.key||"").toLowerCase();var c=String(e.code||"");var action=null;if(!e.altKey&&e.shiftKey&&(k==="p"||c==="KeyP")){action="command-palette";}else if(!e.altKey&&!e.shiftKey&&(k===","||c==="Comma")){action="toggle-settings";}else if(!e.altKey&&!e.shiftKey&&(k==="o"||c==="KeyO")){action="open-folder";}else if(e.altKey&&!e.shiftKey){if(k==="1"||c==="Digit1")action="mode-ide";else if(k==="2"||c==="Digit2")action="mode-ide-only";else if(k==="3"||c==="Digit3")action="mode-agents";else if(k==="l"||c==="KeyL")action="toggle-agent-panel";else if(k==="k"||c==="KeyK")action="cursor-inline";else if(k==="i"||c==="KeyI")action="cursor-composer";else if(k==="j"||c==="KeyJ")action="terminal-deck";else if(k==="b"||c==="KeyB")action="toggle-sidebar";else if(k==="p"||c==="KeyP")action="browser-preview";else if(k==="g"||c==="KeyG")action="spec-graph";else if(k==="w"||c==="KeyW")action="worktrees";else if(k==="m"||c==="KeyM")action="model-hub";}if(action){e.preventDefault();e.stopPropagation();window.parent.postMessage({type:"gaolda:shortcut",action:action},parentOrigin);}},true);}}catch(_){}})();</script>`;
}

function injectHtmlBootstrapScript(html: string): string {
  const script = `${THEIA_WORKBENCH_POLISH_STYLE}${buildTheiaEmbedBootstrapScript()}`;
  const headMatch = /<head(?:\s[^>]*)?>/i.exec(html);
  if (headMatch && headMatch.index !== undefined) {
    const insertAt = headMatch.index + headMatch[0].length;
    return `${html.slice(0, insertAt)}${script}${html.slice(insertAt)}`;
  }
  return `${script}${html}`;
}

function rewriteUpstreamHeaders(
  incoming: http.IncomingHttpHeaders,
  bridgePort: number,
  targetPort: number,
  tokenValue: string | null,
  forceIdentityEncoding = false,
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (
      lower === "host" ||
      lower === "origin" ||
      lower === "referer" ||
      lower === "cookie" ||
      lower === THEIA_EMBED_HEADER_NAME
    ) {
      continue;
    }
    if (forceIdentityEncoding && lower === "accept-encoding") {
      continue;
    }
    headers[key] = value;
  }

  if (forceIdentityEncoding) {
    headers["accept-encoding"] = "identity";
  }

  headers.host = `127.0.0.1:${targetPort}`;
  if (incoming.origin) {
    headers.origin = `http://127.0.0.1:${targetPort}`;
  }
  if (typeof incoming.referer === "string") {
    const bridgePrefixIp = `http://127.0.0.1:${bridgePort}`;
    const bridgePrefixLocal = `http://localhost:${bridgePort}`;
    if (incoming.referer.startsWith(bridgePrefixIp)) {
      headers.referer = stripEmbedParamRaw(
        `http://127.0.0.1:${targetPort}${incoming.referer.slice(bridgePrefixIp.length)}`,
      );
    } else if (incoming.referer.startsWith(bridgePrefixLocal)) {
      headers.referer = stripEmbedParamRaw(
        `http://127.0.0.1:${targetPort}${incoming.referer.slice(bridgePrefixLocal.length)}`,
      );
    }
  }
  const mergedCookie = mergeCookieHeader(incoming.cookie, tokenValue);
  if (mergedCookie) {
    headers.cookie = mergedCookie;
  }
  return headers;
}

function mergeFrameAncestorsCsp(existingCsp: string | string[] | undefined): string {
  if (typeof existingCsp === "string" && existingCsp.trim().length > 0) {
    if (/frame-ancestors\b/i.test(existingCsp)) {
      return existingCsp.replace(/frame-ancestors\b([^;]*)/i, (_m, existingTargets: string) => {
        let next = existingTargets;
        for (const extra of [
          "tauri://localhost",
          "http://tauri.localhost",
          "https://tauri.localhost",
        ]) {
          if (!next.includes(extra)) {
            next += ` ${extra}`;
          }
        }
        return `frame-ancestors${next}`;
      });
    }
    return `${existingCsp}; ${FRAME_ANCESTORS_CSP}`;
  }
  return FRAME_ANCESTORS_CSP;
}

interface LoopbackPortRelay {
  relayOrigin: string;
  close: () => Promise<void>;
}

function injectRelayGuardScript(html: string): string {
  const script = `<script>(function(){var AGY_HUB_PORTS=new Set();function isAgyHubUrl(url){try{var u=new URL(url,window.location.href);return u.protocol==='http:'&&(u.hostname==='127.0.0.1'||u.hostname==='localhost')&&u.port&&parseInt(u.port,10)>=50000&&parseInt(u.port,10)<=65535;}catch(e){return false;}}function getRelayForHub(hubOrigin){var secret=window.sessionStorage?.getItem('__gaolda_theia_embed')||'';return fetch('/__gaolda_local_relay',{method:'POST',headers:{'content-type':'application/json','x-gaolda-embed':secret},body:JSON.stringify({targetUrl:hubOrigin})}).then(function(r){return r.json();}).then(function(j){return j.relayOrigin;}).catch(function(){return null;});}function rewriteIframe(iframe){var src=iframe.getAttribute('src');if(!src||iframe.__gaoldaRelayDone)return;if(!isAgyHubUrl(src))return;var hubOrigin;try{hubOrigin=new URL(src,window.location.href).origin;}catch(e){return;}getRelayForHub(hubOrigin).then(function(relayOrigin){if(!relayOrigin)return;var u=new URL(src,window.location.href);iframe.setAttribute('src',relayOrigin+u.pathname+u.search+u.hash);iframe.__gaoldaRelayDone=true;console.log('[Gaolda] Rewrote AGY iframe to relay:',relayOrigin);});}function sweep(){var iframes=document.querySelectorAll('iframe[src]');for(var i=0;i<iframes.length;i++){rewriteIframe(iframes[i]);}}if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',sweep);}else{sweep();}var mo=new MutationObserver(sweep);mo.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});})();</script>`;
  const headEnd = /<\/head>/i.exec(html);
  if (headEnd && headEnd.index !== undefined) {
    return html.slice(0, headEnd.index) + script + html.slice(headEnd.index);
  }
  const bodyStart = /<body[^>]*>/i.exec(html);
  if (bodyStart && bodyStart.index !== undefined) {
    return (
      html.slice(0, bodyStart.index + bodyStart[0].length) +
      script +
      html.slice(bodyStart.index + bodyStart[0].length)
    );
  }
  return script + html;
}

function injectCsrfCaptureScript(html: string): string {
  const script = `<script>(function(){var rep=function(k,m){try{navigator.sendBeacon("/__gaolda_diag",JSON.stringify({k:k,m:String(m).slice(0,900)}));}catch(_){}};window.addEventListener("message",function(e){var d=e.data;rep("msg","o="+e.origin+" fromParent="+(e.source===window.parent)+" d="+(d&&typeof d==="object"?JSON.stringify(Object.keys(d)).slice(0,120)+" type="+(d.type||d.source||""):typeof d));},true);try{var pp=window.parent.postMessage.bind(window.parent);window.parent.postMessage=function(m,o){rep("out",(m&&typeof m==="object"?JSON.stringify(Object.keys(m)).slice(0,120):typeof m)+" to "+o);return pp(m,o);};}catch(_){}window.addEventListener("error",function(e){rep("error",(e.message||"")+" @"+(e.filename||"")+":"+e.lineno+":"+e.colno);});window.addEventListener("unhandledrejection",function(e){rep("rejection",e.reason&&(e.reason.stack||e.reason.message)||e.reason);});var ce=console.error;console.error=function(){rep("console.error",[].slice.call(arguments).join(" "));return ce.apply(console,arguments);};var cw=console.warn;console.warn=function(){rep("console.warn",[].slice.call(arguments).join(" "));return cw.apply(console,arguments);};[1500,4000,9000].forEach(function(t){setTimeout(function(){rep("snap"+t,"root="+((document.getElementById("root")||{children:[]}).children.length)+" anc="+(location.ancestorOrigins?[].slice.call(location.ancestorOrigins).join(","):"n/a")+" cookie="+(document.cookie?"y":"n")+" csrf="+(window.__APP_CONFIG__?.csrfToken?"y":"n"));},t);});var origFetch=window.fetch&&window.fetch.bind(window);if(origFetch){window.fetch=function(input,init){try{var u=typeof input==="string"?new URL(input,window.location.origin):(input instanceof URL?input:new URL(input.url,window.location.origin));var isAuth=u.pathname==="/auth"||u.pathname==="/auth/mint";if(isAuth||u.origin===window.location.origin){rep("fetch","req "+u.pathname+(init&&init.method?" "+init.method:"")+" auth="+isAuth);return origFetch(input,init).then(function(r){rep("fetch","res "+u.pathname+" "+r.status);if(isAuth){var ct=r.headers.get("content-type")||"";if(ct.includes("application/json")){var cloned=r.clone();return cloned.json().then(function(j){if(j&&j.sessionToken){rep("auth-fetch","token captured");try{var k;(k=window).__APP_CONFIG__??(k.__APP_CONFIG__={});k.csrfToken=j.sessionToken;try{window.localStorage?.setItem("agy_session_csrf_token",j.sessionToken);}catch(_){}}return r;});}}return r;});}}catch(_){}return origFetch(input,init);};}var OrigWS=window.WebSocket;if(OrigWS){window.WebSocket=function(url,protocols){rep("ws","new "+url);var ws=protocols!==undefined?new OrigWS(url,protocols):new OrigWS(url);ws.addEventListener("open",function(){rep("ws","open "+url);});ws.addEventListener("error",function(e){rep("ws","error "+url);});ws.addEventListener("close",function(e){rep("ws","close "+url+" "+e.code);});return ws;};}try{var origCreateRoot=window.ReactDOM?.createRoot;if(origCreateRoot){window.ReactDOM.createRoot=function(){rep("react","createRoot called");return origCreateRoot.apply(this,arguments);};}var origRootRender=window.ReactDOM?.createRoot?.prototype?.render;if(origRootRender){window.ReactDOM.createRoot.prototype.render=function(){rep("react","root.render called");return origRootRender.apply(this,arguments);};}}catch(_){}try{if(window.F9){var origF9=window.F9;window.F9=function(){rep("F9","called");try{var r=origF9.apply(this,arguments);rep("F9","returned "+r);return r;}catch(e){rep("F9","threw "+(e.message||e));throw e;}};}}catch(_){}try{if(window.wOe){var origWOe=window.wOe;window.wOe=function(){rep("wOe","called");var p=origWOe.apply(this,arguments);p.then(function(){rep("wOe","resolved");},function(e){rep("wOe","rejected "+(e.message||e));});return p;};}}catch(_){}try{if(window.kxe){var origKxe=window.kxe;window.kxe=function(){rep("kxe","called");var p=origKxe.apply(this,arguments);p.then(function(){rep("kxe","resolved");},function(e){rep("kxe","rejected "+(e.message||e));});return p;};}}catch(_){}<\/script>`;
  const headEnd = /<\/head>/i.exec(html);
  if (headEnd && headEnd.index !== undefined) {
    return html.slice(0, headEnd.index) + script + html.slice(headEnd.index);
  }
  const bodyStart = /<body[^>]*>/i.exec(html);
  if (bodyStart && bodyStart.index !== undefined) {
    return (
      html.slice(0, bodyStart.index + bodyStart[0].length) +
      script +
      html.slice(bodyStart.index + bodyStart[0].length)
    );
  }
  return script + html;
}

interface ParsedLoopbackTarget {
  scheme: "http:" | "https:";
  host: string;
  port: number;
}

function parseValidatedLoopbackRelayTarget(rawTargetUrl: unknown): ParsedLoopbackTarget | null {
  if (typeof rawTargetUrl !== "string" || !rawTargetUrl.trim()) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawTargetUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    return null;
  }
  const portNum = Number.parseInt(parsed.port, 10);
  if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535) {
    return null;
  }
  return { scheme: parsed.protocol, host, port: portNum };
}

function parseValidatedLoopbackRelayTargetPort(rawTargetUrl: unknown): number | null {
  const parsed = parseValidatedLoopbackRelayTarget(rawTargetUrl);
  return parsed ? parsed.port : null;
}

async function startLoopbackPortRelay(target: ParsedLoopbackTarget): Promise<LoopbackPortRelay> {
  const relaySockets = new Set<Duplex>();
  let relayPort = 0;
  let relayClosing = false;
  const track = (s: Duplex) => {
    relaySockets.add(s);
    s.once("close", () => relaySockets.delete(s));
  };

  const requestModule = target.scheme === "https:" ? https : http;

  const relayServer = http.createServer((req, res) => {
    if (req.method === "POST" && (req.url ?? "") === "/__gaolda_diag") {
      const parts: Buffer[] = [];
      req.on("data", (c: Buffer) => parts.length < 8 && parts.push(c));
      req.on("end", () => {
        try {
          fs.appendFileSync(
            path.join(process.env.HOME ?? "/tmp", ".gaolda", "run", "agy-diag.log"),
            `${Buffer.concat(parts).toString("utf8")}\n`,
          );
        } catch {}
        res.writeHead(204);
        res.end();
      });
      return;
    }
    if (relayClosing) {
      res.writeHead(503, { "Content-Type": "text/plain" });
      res.end("Relay closing");
      return;
    }
    const acceptHeader = String(req.headers.accept ?? "").toLowerCase();
    const requestPath = (req.url ?? "/").split("?", 1)[0] ?? "/";
    const mayBeHtml =
      requestPath === "/" || requestPath.endsWith(".html") || acceptHeader.includes("text/html");
    const headers: http.OutgoingHttpHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined) continue;
      const lower = k.toLowerCase();
      if (lower === "host" || lower === "origin" || lower === "referer") continue;
      // The HTML branch below buffers and rewrites the body, so compressed upstream
      // bodies cannot be forwarded verbatim: forcing identity avoids sending a
      // plain-text body that still claims `content-encoding: gzip`.
      if (mayBeHtml && lower === "accept-encoding") continue;
      headers[k] = v;
    }
    if (mayBeHtml) {
      headers["accept-encoding"] = "identity";
    }
    const targetOrigin = `${target.scheme}//${target.host}:${target.port}`;
    headers.host = `${target.host}:${target.port}`;
    if (typeof req.headers.origin === "string") {
      headers.origin = targetOrigin;
    }
    if (typeof req.headers.referer === "string") {
      headers.referer = req.headers.referer
        .replace(`http://127.0.0.1:${relayPort}`, targetOrigin)
        .replace(`http://localhost:${relayPort}`, targetOrigin);
    }

    const upstreamReq = requestModule.request(
      {
        host: target.host,
        port: target.port,
        method: req.method,
        path: req.url ?? "/",
        headers,
        rejectUnauthorized: false,
      },
      (upstreamRes) => {
        const ct = String(upstreamRes.headers["content-type"] ?? "").toLowerCase();
        const isHtml = ct.includes("text/html");
        const outHeaders: http.OutgoingHttpHeaders = {};
        for (const [k, v] of Object.entries(upstreamRes.headers)) {
          if (v === undefined) continue;
          const lower = k.toLowerCase();
          if (lower === "x-frame-options") continue;
          // The HTML branch buffers and rewrites the body as plain UTF-8, so upstream
          // framing/encoding headers cannot be forwarded verbatim.
          if (isHtml && (lower === "transfer-encoding" || lower === "content-encoding")) {
            continue;
          }
          outHeaders[k] = v;
        }
        if (isHtml) {
          outHeaders["content-security-policy"] = mergeFrameAncestorsCsp(
            outHeaders["content-security-policy"],
          );
        }

        if (isHtml) {
          const chunks: Buffer[] = [];
          upstreamRes.on("data", (chunk) => chunks.push(chunk));
          upstreamRes.on("end", () => {
            let body = Buffer.concat(chunks).toString("utf8");
            body = injectCsrfCaptureScript(body);
            body = injectRelayGuardScript(body);
            const bodyBuf = Buffer.from(body, "utf8");
            outHeaders["content-length"] = String(bodyBuf.length);
            res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.statusMessage, outHeaders);
            res.end(bodyBuf);
          });
        } else {
          res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.statusMessage, outHeaders);
          upstreamRes.pipe(res);
        }
      },
    );
    upstreamReq.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
      res.end("Local target unavailable");
    });
    req.on("aborted", () => upstreamReq.destroy());
    req.pipe(upstreamReq);
  });

  relayServer.on("connection", track);
  relayServer.on("upgrade", (req, clientSocket, head) => {
    track(clientSocket);
    if (relayClosing) {
      clientSocket.destroy();
      return;
    }
    const upstreamSocket = net.connect(target.port, target.host);
    track(upstreamSocket);
    const teardown = () => {
      if (!clientSocket.destroyed) clientSocket.destroy();
      if (!upstreamSocket.destroyed) upstreamSocket.destroy();
    };
    const targetOrigin = `${target.scheme}//${target.host}:${target.port}`;
    upstreamSocket.on("error", teardown);
    clientSocket.on("error", teardown);
    upstreamSocket.once("connect", () => {
      const lines = [`${req.method ?? "GET"} ${req.url ?? "/"} HTTP/1.1`];
      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined) continue;
        const lower = k.toLowerCase();
        const val =
          lower === "host"
            ? `${target.host}:${target.port}`
            : lower === "origin"
              ? targetOrigin
              : v;
        if (Array.isArray(val)) {
          for (const item of val) lines.push(`${k}: ${item}`);
        } else {
          lines.push(`${k}: ${String(val)}`);
        }
      }
      upstreamSocket.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) upstreamSocket.write(head);
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    });
  });

  await new Promise<void>((resolve, reject) => {
    relayServer.once("error", reject);
    relayServer.listen(0, "127.0.0.1", () => {
      relayServer.off("error", reject);
      const addr = relayServer.address();
      if (!addr || typeof addr === "string" || addr.port <= 0) {
        reject(new Error("Failed to allocate relay port"));
        return;
      }
      relayPort = addr.port;
      resolve();
    });
  });
  relayServer.unref();

  return {
    relayOrigin: `http://127.0.0.1:${relayPort}`,
    close: () =>
      new Promise<void>((resolve) => {
        relayClosing = true;
        for (const s of relaySockets) s.destroy();
        relaySockets.clear();
        relayServer.close(() => resolve());
      }),
  };
}

const THEIA_RESOURCE_PREFIX = "/webview/theia-resource/";
const THEIA_RESOURCE_MIME: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

function resolveTheiaResourceFile(pathname: string, roots: readonly string[]): string | null {
  if (!pathname.startsWith(THEIA_RESOURCE_PREFIX)) {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname.slice(THEIA_RESOURCE_PREFIX.length));
  } catch {
    return null;
  }
  const withoutLeadingSlash = decoded.replace(/^\/+/, "");
  // Theia emits `.../theia-resource/file///abs/path` (no colon) while VS Code-style
  // URIs use `file:///abs/path`; accept both.
  if (!/^file(?::|\/)/i.test(withoutLeadingSlash)) {
    return null;
  }
  let fsPath = withoutLeadingSlash.replace(/^file:?\/*/i, "/");
  // file:///C:/... on Windows keeps a leading slash before the drive letter.
  if (/^\/[A-Za-z]:[\\/]/.test(fsPath)) {
    fsPath = fsPath.slice(1);
  }
  if (!fsPath || fsPath.includes("\0")) {
    return null;
  }
  const resolved = path.resolve(fsPath);
  for (const root of roots) {
    const resolvedRoot = path.resolve(root);
    if (resolved === resolvedRoot || resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
      return resolved;
    }
  }
  return null;
}

function serveTheiaResourceFile(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  filePath: string,
): boolean {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return false;
  }
  if (!stat.isFile()) {
    return false;
  }
  res.writeHead(200, {
    "Content-Type":
      THEIA_RESOURCE_MIME[path.extname(filePath).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  if ((req.method ?? "GET").toUpperCase() === "HEAD") {
    res.end();
    return true;
  }
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
  return true;
}

export interface LoopbackAuthBridgeOptions {
  targetPort: number;
  initialToken?: string | null;
  embedSecret?: string;
  /** Local directories that may be served for `/webview/theia-resource/file/...` webview assets. */
  resourceRoots?: readonly string[];
}

export interface LoopbackAuthBridge {
  port: number;
  embedSecret: string;
  url: string;
  setToken(token: string | null): void;
  close(): Promise<void>;
}

/**
 * Loopback reverse proxy that enforces a per-launch 256-bit `embedSecret` (closing local RCE
 * without an `Origin` header) and bridges Eclipse Theia's `SameSite=Strict` `theia-connection-token`
 * cookie server-side on `127.0.0.1` so cross-scheme/cross-site WebView iframes
 * (`tauri://localhost`, `http://tauri.localhost`, `http://localhost:5173`) can connect to
 * Socket.IO and WebSockets even when WKWebView/Safari drops third-party iframe cookies.
 */
export async function startLoopbackAuthBridge(
  opts: LoopbackAuthBridgeOptions,
): Promise<LoopbackAuthBridge> {
  const { targetPort } = opts;
  const resourceRoots = opts.resourceRoots ?? [];
  const embedSecret = opts.embedSecret ?? randomBytes(32).toString("hex");
  let capturedToken: string | null = opts.initialToken ?? null;
  let bridgePort = 0;
  let closing = false;
  const activeSockets = new Set<Duplex>();
  const relaysByTargetPort = new Map<number, Promise<LoopbackPortRelay>>();

  const trackSocket = (socket: Duplex) => {
    activeSockets.add(socket);
    socket.once("close", () => {
      activeSockets.delete(socket);
    });
  };

  const server = http.createServer((req, res) => {
    if (closing) {
      res.writeHead(503, { "Content-Type": "text/plain" });
      res.end("IDE bridge closing");
      return;
    }

    if (!isAllowedBridgeOrigin(req.headers.origin, bridgePort)) {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Forbidden origin");
      return;
    }

    const rawUrl = req.url ?? "/";
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, "http://127.0.0.1");
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain" });
      res.end("Bad request");
      return;
    }

    // WebView assets normally come from Theia's service worker. When the SW is unavailable
    // (Tauri WKWebView), serve extension files directly so module scripts and their chunks load.
    if (resourceRoots.length > 0 && (req.method === "GET" || req.method === "HEAD")) {
      const resourceFile = resolveTheiaResourceFile(parsedUrl.pathname, resourceRoots);
      if (resourceFile && serveTheiaResourceFile(req, res, resourceFile)) {
        return;
      }
    }

    const isStaticAsset = isReadOnlyStaticAssetRequest(req, parsedUrl.pathname);
    const acceptHeader = String(req.headers.accept ?? "").toLowerCase();
    const mayBeHtml =
      !isStaticAsset &&
      (parsedUrl.pathname === "/" ||
        parsedUrl.pathname.endsWith(".html") ||
        acceptHeader.includes("text/html"));

    const isDiagEndpoint = req.method === "POST" && parsedUrl.pathname === "/__gaolda_diag";

    if (!isStaticAsset && !mayBeHtml && !isDiagEndpoint) {
      const presented = extractPresentedEmbedSecret(req, parsedUrl);
      if (!verifyTheiaEmbedSecret(presented, embedSecret)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("Forbidden: missing or invalid embed secret");
        return;
      }
    }

    if (req.method?.toUpperCase() === "POST" && parsedUrl.pathname === "/__gaolda_local_relay") {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on("data", (c: Buffer) => {
        total += c.byteLength;
        if (total <= 16384) chunks.push(c);
      });
      req.on("end", () => {
        let parsedTarget: ParsedLoopbackTarget | null = null;
        try {
          const parsedBody = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            targetUrl?: unknown;
          };
          parsedTarget = parseValidatedLoopbackRelayTarget(parsedBody.targetUrl);
        } catch {
          parsedTarget = null;
        }
        if (
          parsedTarget === null ||
          parsedTarget.port === targetPort ||
          parsedTarget.port === bridgePort
        ) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Invalid loopback target" }));
          return;
        }
        let pending = relaysByTargetPort.get(parsedTarget.port);
        if (!pending) {
          pending = startLoopbackPortRelay(parsedTarget).catch((err) => {
            relaysByTargetPort.delete(parsedTarget.port);
            throw err;
          });
          relaysByTargetPort.set(parsedTarget.port, pending);
        }
        void pending
          .then((relay) => {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ relayOrigin: relay.relayOrigin }));
          })
          .catch(() => {
            res.writeHead(502, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Relay start failed" }));
          });
      });
      return;
    }

    const upstreamPath = stripEmbedParamRaw(rawUrl);
    const upstreamHeaders = rewriteUpstreamHeaders(
      req.headers,
      bridgePort,
      targetPort,
      capturedToken,
      mayBeHtml,
    );

    const upstreamReq = http.request(
      {
        host: "127.0.0.1",
        port: targetPort,
        method: req.method,
        path: upstreamPath,
        headers: upstreamHeaders,
      },
      (upstreamRes) => {
        const freshToken = extractTheiaConnectionToken(upstreamRes.headers["set-cookie"]);
        if (freshToken) {
          capturedToken = freshToken;
        }

        const outHeaders: http.OutgoingHttpHeaders = {};
        for (const [key, value] of Object.entries(upstreamRes.headers)) {
          if (value === undefined) continue;
          const lower = key.toLowerCase();
          if (lower === "set-cookie") {
            const kept = stripTheiaTokenSetCookies(value);
            if (kept) {
              outHeaders["set-cookie"] = kept;
            }
            continue;
          }
          if (lower === "x-frame-options") {
            continue;
          }
          outHeaders[key] = value;
        }

        const contentType = String(upstreamRes.headers["content-type"] ?? "").toLowerCase();
        const contentEncoding = String(upstreamRes.headers["content-encoding"] ?? "").toLowerCase();
        const isUncompressedHtml =
          contentType.includes("text/html") &&
          (contentEncoding === "" || contentEncoding === "identity");
        const skipBootstrapInjection = parsedUrl.pathname === "/webview/fake.html";

        if (contentType.includes("text/html")) {
          outHeaders["content-security-policy"] = mergeFrameAncestorsCsp(
            outHeaders["content-security-policy"],
          );

          if (parsedUrl.searchParams.has(THEIA_EMBED_QUERY_PARAM)) {
            const embedCookie = `${THEIA_EMBED_COOKIE_NAME}=${embedSecret}; Path=/; HttpOnly; SameSite=Lax`;
            const existingCookies = outHeaders["set-cookie"];
            if (Array.isArray(existingCookies)) {
              outHeaders["set-cookie"] = [...existingCookies, embedCookie];
            } else if (typeof existingCookies === "string") {
              outHeaders["set-cookie"] = [existingCookies, embedCookie];
            } else {
              outHeaders["set-cookie"] = [embedCookie];
            }
          }
        }

        if (isUncompressedHtml && !skipBootstrapInjection) {
          const chunks: Buffer[] = [];
          upstreamRes.on("data", (chunk: Buffer | string) => {
            chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
          });
          upstreamRes.on("end", () => {
            const html = Buffer.concat(chunks).toString("utf8");
            const injected = injectRelayGuardScript(injectHtmlBootstrapScript(html));
            const buf = Buffer.from(injected, "utf8");
            const { "transfer-encoding": _te, ...cleanOutHeaders } = outHeaders;
            cleanOutHeaders["content-length"] = String(buf.byteLength);
            res.writeHead(
              upstreamRes.statusCode ?? 502,
              upstreamRes.statusMessage,
              cleanOutHeaders,
            );
            res.end(buf);
          });
          upstreamRes.on("error", () => {
            if (!res.headersSent) {
              res.writeHead(502, { "Content-Type": "text/plain" });
            }
            res.end("IDE host unavailable");
          });
          return;
        }

        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.statusMessage, outHeaders);
        upstreamRes.pipe(res);
      },
    );

    upstreamReq.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain" });
      }
      res.end("IDE host unavailable");
    });

    req.on("aborted", () => {
      upstreamReq.destroy();
    });

    req.pipe(upstreamReq);
  });

  server.on("connection", (socket) => {
    trackSocket(socket);
  });

  server.on("upgrade", (req, clientSocket, head) => {
    trackSocket(clientSocket);

    if (closing || !isAllowedBridgeOrigin(req.headers.origin, bridgePort)) {
      clientSocket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
      return;
    }

    const rawUpgradeUrl = req.url ?? "/";
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUpgradeUrl, "http://127.0.0.1");
    } catch {
      clientSocket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
      return;
    }

    const presented = extractPresentedEmbedSecret(req, parsedUrl);
    if (!verifyTheiaEmbedSecret(presented, embedSecret)) {
      clientSocket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
      return;
    }

    const upstreamPath = stripEmbedParamRaw(rawUpgradeUrl);
    const upstreamSocket = net.connect(Number(parsedUrl.port), parsedUrl.hostname);
    trackSocket(upstreamSocket);

    const teardown = () => {
      if (!clientSocket.destroyed) clientSocket.destroy();
      if (!upstreamSocket.destroyed) upstreamSocket.destroy();
    };

    upstreamSocket.on("error", teardown);
    clientSocket.on("error", teardown);

    upstreamSocket.once("connect", () => {
      const upstreamHeaders = rewriteUpstreamHeaders(
        req.headers,
        bridgePort,
        Number(parsedUrl.port),
        capturedToken,
      );
      const headerLines: string[] = [`${req.method ?? "GET"} ${upstreamPath} HTTP/1.1`];
      for (const [key, value] of Object.entries(upstreamHeaders)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) {
            headerLines.push(`${key}: ${item}`);
          }
        } else {
          headerLines.push(`${key}: ${String(value)}`);
        }
      }
      upstreamSocket.write(`${headerLines.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) {
        upstreamSocket.write(head);
      }
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || typeof address === "string" || address.port <= 0) {
        reject(new Error("Failed to bind loopback auth bridge port"));
        return;
      }
      bridgePort = address.port;
      resolve();
    });
  });

  server.unref();

  let closePromise: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closePromise) {
      return closePromise;
    }
    closing = true;
    closePromise = Promise.allSettled(
      [...relaysByTargetPort.values()].map((p) => p.then((r) => r.close()).catch(() => undefined)),
    ).then(
      () =>
        new Promise<void>((resolve) => {
          relaysByTargetPort.clear();
          for (const sock of activeSockets) {
            sock.destroy();
          }
          activeSockets.clear();
          server.close(() => resolve());
        }),
    );
    return closePromise;
  };

  return {
    port: bridgePort,
    embedSecret,
    url: `http://127.0.0.1:${bridgePort}/?${THEIA_EMBED_QUERY_PARAM}=${encodeURIComponent(embedSecret)}`,
    setToken(token: string | null) {
      capturedToken = token;
    },
    close,
  };
}
