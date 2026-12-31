// Only run under the Island repo's Electron ABI. Never load the business database for a lock probe.
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const Database = createRequire(path.resolve("package.json"))("better-sqlite3");
const [source, target, verify] = process.argv.slice(2);
const local = name => path.join(source, ".island", name);

function copyTree(from, to, links = new Map()) {
  const stat = fs.lstatSync(from, { bigint:true });
  if (stat.isSymbolicLink()) throw Error("场景含目录联接或符号链接，已停止复制");
  if (stat.isDirectory()) {
    fs.mkdirSync(to);
    for (const file of fs.readdirSync(from)) {
      copyTree(path.join(from,file), path.join(to,file), links);
    }
    return;
  }
  if (!stat.isFile()) throw Error("场景含特殊文件，已停止复制");
  // Preserve the deliberate hard-link pair inside dirty, never link back to the source.
  const key = stat.dev + "/" + stat.ino;
  if (stat.nlink > 1n && links.has(key)) fs.linkSync(links.get(key),to);
  else {
    fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);
    if (stat.nlink > 1n) links.set(key,to);
  }
}

function check() {
  if (["app.db-wal","app.db-journal"].some(name => fs.statSync(local(name),{ throwIfNoEntry:false })?.size)) {
    throw Error("存在未完成的写入，请从原工作区正常启动并完全退出后再试");
  }
  if (verify === "healthy") {
    const db = new Database(local("app.db"), {readonly:true,fileMustExist:true});
    try {
      const manifest = JSON.parse(fs.readFileSync(local("manifest.json"),"utf8"));
      const identity = db.prepare("SELECT * FROM root_identity").get();
      if (identity.dataset_id !== manifest.id || identity.schema_version !== manifest.version ||
        db.pragma("quick_check",{simple:true}) !== "ok") throw Error("快照数据库校验失败");
    } finally { db.close(); }
  }
  if (target) copyTree(source,target);
}
try {
  const lock = new Database(local("session.lock"),{fileMustExist:true,timeout:0});
  try { lock.exec("BEGIN EXCLUSIVE"); check(); }
  finally { lock.close(); }
} catch(error) {
  console.error(error.code === "SQLITE_BUSY" ? "数据根正被其他实例使用，请完全退出后再试" : error.message);
  process.exitCode = 1;
}
