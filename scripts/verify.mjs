import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { SCENARIOS } from "../src/scenarios.mjs";


const root=fileURLToPath(new URL("../",import.meta.url));
const pkg=JSON.parse(fs.readFileSync(path.join(root,"package.json"),"utf8"));
assert.equal(pkg.version,JSON.parse(fs.readFileSync(path.join(root,"package-lock.json"),"utf8")).version);
assert(pkg.build.files.includes("generator/**/*"));
const packaged=process.argv.includes("--package");
const base=packaged?path.join(root,"release",pkg.version,"win-unpacked/resources/app"):root;
if (packaged) {
  assert.equal(JSON.parse(fs.readFileSync(path.join(base,"package.json"),"utf8")).version,pkg.version);
  assert(fs.statSync(path.join(root,"release",pkg.version,"IslandLauncher-Setup-"+pkg.version+".exe")).size>0);
}
// The web badge and the native app must come from the same artwork.
const ico=fs.readFileSync(path.join(base,pkg.build.win.icon));
const badge=fs.readFileSync(path.join(base,"public/island-icon.png"));
assert.equal(ico.readUInt32LE(0),0x10000,"无效的 ICO 文件");
const sizes=new Set();
for (let i=0; i<ico.readUInt16LE(4); i++) {
  const entry=6+i*16;
  const size=ico[entry] || 256;
  const offset=ico.readUInt32LE(entry+12);
  const png=ico.subarray(offset,offset+ico.readUInt32LE(entry+8));
  assert.equal(png.readUInt32BE(16),size);
  assert.equal(png.readUInt32BE(20),size);
  assert.equal(png[25],6,"图标需要 RGBA 透明通道");
  if (size===128) assert(png.equals(badge),"网页与窗口图标不一致");
  sizes.add(size);
}
for (const size of [16,24,32,48,64,128,256]) assert(sizes.has(size),"缺少图标尺寸 "+size);
const files=["server.mjs","public/index.html","public/style.css","public/app.js","public/workbench.js","public/settings.js","public/reviews.js","generator/entry.ts","launcher/main.mjs","launcher/preload.cjs",
  "public/lighthouse.jpg","public/icons.svg",
  ...fs.readdirSync(path.join(root,"src")).map(file=>"src/"+file)];
for (const file of files) {
  const input=path.join(base,file);
  assert(fs.statSync(input).size>0,file);
  if (/\.[cm]?js$/.test(file)) {
    const result=spawnSync(process.execPath,["--check",input],{encoding:"utf8",windowsHide:true});
    assert.equal(result.status,0,result.stderr || result.error?.message);
  }
}
if (!packaged) {
  await import("./verify-data.mjs");
  await import("./verify-locations.mjs");
}
assert.equal(new Set(SCENARIOS.map(s=>s.workspaceId)).size,SCENARIOS.length);
const page=fs.readFileSync(path.join(base,"public/index.html"),"utf8");
assert(!/<section id="(tests|scenes|diagnosis)" class="hidden"/.test(page));
for (const file of ["app.js","reviews.js","workbench.js","settings.js"]) {
  assert(page.includes('src="/'+file+'"'),"页面未加载 "+file);
  const script=fs.readFileSync(path.join(base,"public",file),"utf8");
  for (const [,id] of script.matchAll(/\$\("#([\w-]+)"\)/g)) assert(page.includes('id="'+id+'"'),"缺少 #"+id);
}
console.log("Launcher "+pkg.version+" · "+files.length+" 个文件通过静态检查"+(packaged?"（解包目录）":""));
