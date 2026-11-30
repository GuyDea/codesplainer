/**
 * The script that runs in every sandboxed frame before agent code. It reports its height, follows
 * theme changes, keeps honest playgrounds from breaking the app (fragment links, history entries,
 * Escape leaves the frame), and replaces APIs that throw in an opaque origin (storage, cookies,
 * dialogs) with harmless in-memory stand-ins. It is not a security boundary: the sandbox and the
 * CSP are. In widget mode it also exposes `codesplainer.submit(value)`. The first script error
 * (a later script that doesn't parse, an exception, a rejected promise) is reported once per mount.
 */

const SOURCE = `(function(){
var N=__NONCE__,M=__MODE__,P=parent;
var erred=false;function fail(m){if(erred)return;erred=true;try{P.postMessage({type:"cs:error",nonce:N,message:String(m||"Script error").slice(0,200)},"*")}catch(x){}}
window.addEventListener("error",function(e){fail(e&&e.message)});window.addEventListener("unhandledrejection",function(e){var r=e&&e.reason;fail(r&&r.message?r.message:r)});
function def(o,k,v){try{Object.defineProperty(o,k,{value:v,writable:false,configurable:false})}catch(e){}}
def(window,"RTCPeerConnection",undefined);def(window,"webkitRTCPeerConnection",undefined);def(window,"RTCDataChannel",undefined);
var used=0;
function store(){var m=new Map();var s={
getItem:function(k){k=String(k);return m.has(k)?m.get(k):null},
setItem:function(k,v){k=String(k);v=String(v);var old=m.has(k)?k.length+m.get(k).length:0;var next=used-old+k.length+v.length;if(next>1048576){var e=new Error("The storage quota was exceeded.");e.name="QuotaExceededError";throw e}m.set(k,v);used=next},
removeItem:function(k){k=String(k);if(m.has(k)){used-=k.length+m.get(k).length;m.delete(k)}},
clear:function(){m.forEach(function(v,k){used-=k.length+v.length});m.clear()},
key:function(i){var keys=Array.from(m.keys());return i>=0&&i<keys.length?keys[i]:null}};
Object.defineProperty(s,"length",{get:function(){return m.size}});return s}
try{Object.defineProperty(window,"localStorage",{value:store(),configurable:true})}catch(e){}
try{Object.defineProperty(window,"sessionStorage",{value:store(),configurable:true})}catch(e){}
try{Object.defineProperty(document,"cookie",{get:function(){return""},set:function(){},configurable:true})}catch(e){}
var told=false;function dialog(r){return function(){if(!told){told=true;console.info("Dialogs are not available in this sandbox.")}return r}}
try{window.alert=dialog(undefined);window.confirm=dialog(false);window.prompt=dialog(null)}catch(e){}
try{history.pushState=function(){};history.replaceState=function(){}}catch(e){}
document.addEventListener("click",function(e){var t=e.target;var a=t&&t.closest?t.closest('a[href^="#"]'):null;if(!a)return;e.preventDefault();var h=a.getAttribute("href").slice(1);if(!h){window.scrollTo(0,0);return}var el=null;try{el=document.getElementById(decodeURIComponent(h))}catch(x){}if(el)el.scrollIntoView()},true);
window.addEventListener("keydown",function(e){if(e.key==="Escape")P.postMessage({type:"cs:escape",nonce:N},"*")},true);
var last=-1,raf=0;function report(){raf=0;var h=Math.ceil(document.documentElement.scrollHeight||0);if(h!==last){last=h;P.postMessage({type:"cs:resize",nonce:N,height:h},"*")}}
function schedule(){if(!raf)raf=requestAnimationFrame(report)}
try{new ResizeObserver(schedule).observe(document.documentElement)}catch(e){}
window.addEventListener("load",schedule);
window.addEventListener("message",function(e){if(e.source!==P)return;var d=e.data;if(!d||d.type!=="cs:theme"||(d.scheme!=="light"&&d.scheme!=="dark")||typeof d.vars!=="object")return;var r=document.documentElement;for(var k in d.vars){if(/^--cs-[a-z0-9-]+$/.test(k))r.style.setProperty(k,String(d.vars[k]))}r.style.colorScheme=d.scheme});
if(M==="widget"){def(window,"codesplainer",Object.freeze({submit:function(v){P.postMessage({type:"cs:answer",nonce:N,value:v},"*")}}))}
})();`;

/** The bootstrap with its nonce and mode filled in (JSON-encoded, so no quoting issues). */
export function bootstrapScript(nonce: string, mode: 'view' | 'widget'): string {
  return SOURCE.replace('__NONCE__', JSON.stringify(nonce)).replace(
    '__MODE__',
    JSON.stringify(mode),
  );
}
