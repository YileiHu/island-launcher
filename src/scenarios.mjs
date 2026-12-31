import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { LAUNCHER_ROOT,readJson,writeJson } from "./config.mjs";
import { checkTarget, install, staging } from "./scenarioStorage.mjs";
import { startScenarioTask, electronExe } from "./runner.mjs";

export const SCENARIOS = [
  {
    id: "empty", name: "空态", workspaceId: "scenario-empty", dir: "IslandData-Dev-Empty",
    description: "全新数据根 + 一个空笔记库，验证各模块空态与首次使用引导",
    checklist: ["笔记库显示空态与新建入口", "PDF / 白板库显示导入引导", "养成与任务为空态", "不出现异常页入口"],
  },
  {
    id: "dirty", name: "异常文件（大量）", workspaceId: "scenario-dirty", dir: "IslandData-Dev-Dirty",
    description: "约 100 个各种异常文件：笔记 50+（frontmatter / 编码 / 文件名 / 内容 / 附件 / 只读 / 缺失 / 被替换）、PDF 25+、白板 25+，另含硬链接库、缺失库、空库与非笔记文件库",
    checklist: [
      "异常页出现大量 missing / changed / invalid / unsupported 项且可筛选与查看详情",
      "损坏 / 空对象 / 数组 / 断链 / 重复节点 / 自环 / 未来版本白板打开有提示",
      "零字节、伪装、图片伪装、截断、只有文件头、坏 xref PDF 打开报错",
      "只读笔记 / PDF / 白板编辑保存报错",
      "编码错误 / UTF-16 / BOM / NUL / 二进制 / 超大 / 超长单行 / 深层目录 / 特殊字符 / emoji 笔记可打开",
      "缺失附件 / 0 字节附件 / 伪装附件 / 路径穿越引用有提示",
      "链接库（硬链接）扫描报错，缺失库显示来源不可用，不拖垮其他库",
    ],
  },
  {
    id: "broken", name: "无法打开数据区", workspaceId: "scenario-broken", dir: "IslandData-Dev-Broken",
    description: "数据根、目录结构与 profile 指针完整，但数据库被故意破坏：启动后停在引导界面（无法使用该目录）",
    checklist: [
      "启动开发 / 构建版后停在引导界面，不进入主界面",
      "显示无法使用该目录的提示与「重试 / 重新定位 / 退出」按钮",
      "启动器显示有效的 manifest 版本，数据根内笔记 / PDF / 白板文件仍在",
      "选择不同 ID 的目录时拒绝重新定位并保留原绑定",
      "使用同 ID 的完整健康副本重新定位后可进入（无副本时保留待测）",
    ],
  },
];

const SCENARIO_BY_ID = new Map(SCENARIOS.map(s => [s.id, s]));

function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Minimal generated test document keeps a fresh data home independent of user libraries.
function samplePdf() {
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    ...[5,6].map(n=>"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 520] /Resources << /Font << /F1 7 0 R >> >> /Contents "+n+" 0 R >>"),
    ...[1,2].map(n=>{
      const body="BT /F1 18 Tf 40 440 Td (Island / Sample page "+n+") Tj ET\n";
      return "<< /Length "+body.length+" >>\nstream\n"+body+"endstream";
    }),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf="%PDF-1.4\n";
  const entries=["0000000000 65535 f \n"];
  objects.forEach((obj,i)=>{
    entries.push(String(pdf.length).padStart(10,"0")+" 00000 n \n");
    pdf+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";
  });
  return pdf+"xref\n0 8\n"+entries.join("")+"trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n"+pdf.length+"\n%%EOF\n";
}

export function ensureMediaPool(cfg) {
  const mediaDir = path.join(cfg.dataHome, "media");
  const pdfDir = path.join(mediaDir, "pdf");
  const imgDir = path.join(mediaDir, "img");
  fs.mkdirSync(pdfDir, { recursive: true });
  fs.mkdirSync(imgDir, { recursive: true });
  const pdfs = fs.readdirSync(pdfDir,{withFileTypes:true}).filter(f=>f.isFile() && f.name.toLowerCase().endsWith(".pdf"))
    .map(f=>path.join(pdfDir,f.name)).sort();
  if (!pdfs.length) {
    const sample=path.join(pdfDir,"island-sample.pdf");
    fs.writeFileSync(sample,samplePdf(),{flag:"wx"});
    pdfs.push(sample);
  }
  const img = path.join(imgDir, "diagram.png");
  if (!fs.existsSync(img)) {
    const candidates = [
      path.join(cfg.islandRepo, "public", "icon-128.png"),
      path.join(cfg.islandRepo, "assets", "island-icon.png"),
    ];
    const src = candidates.find(file => fs.existsSync(file));
    if (src) fs.copyFileSync(src, img);
  }
  return { pdfs, image: fs.existsSync(img) ? img : null };
}

export async function bundleGenerator(cfg) {
  const repo = cfg.islandRepo;
  const outDir = path.join(repo, "node_modules", ".cache", "island-launcher");
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, "gen.mjs");
  const entry = path.join(LAUNCHER_ROOT, "generator", "entry.ts");
  const { rolldown } = await import(pathToFileURL(path.join(repo, "node_modules", "rolldown", "dist", "index.mjs")).href);
  const bundle = await rolldown({
    input: entry,
    platform: "node",
    external: [/^node:/, "better-sqlite3"],
    resolve: { alias: { "@island": repo } },
    output: { format: "esm", file: out },
  });
  await bundle.write({ format: "esm", file: out });
  await bundle.close();
  return out;
}

export function scenarioMeta(key) {
  const meta = SCENARIO_BY_ID.get(key) || SCENARIOS.find(s=>s.workspaceId===key);
  if (!meta) throw Error("未知测试场景");
  return meta;
}

export function generatorIssue(cfg) {
  if (!cfg.islandRepo) return "生成场景需要在本机路径中指定 Island 源码";
  const repo = cfg.islandRepo;
  for (const file of [path.join(LAUNCHER_ROOT,"generator/entry.ts"),electronExe(repo),
    path.join(repo,"node_modules/rolldown/dist/index.mjs"),path.join(repo,"electron/dataRoot.ts")]) {
    if (!fs.existsSync(file)) return "缺少生成依赖 " + file;
  }
  return "";
}

export async function startScenario(cfg,meta,reset) {
  const issue = generatorIssue(cfg);
  if (issue) throw Error(issue);
  const {ws} = checkTarget(cfg,meta,reset);
  const media = ensureMediaPool(cfg);
  const bundle = await bundleGenerator(cfg);
  const temp = staging(cfg);
  const specFile = path.join(temp.dir,"spec.json");
  const resultFile = path.join(temp.dir,"result.json");
  writeJson(specFile,{root:temp.root,profile:temp.profile,version:readJson(path.join(cfg.islandRepo,"package.json")).version,
    scenario:meta.id,today:localDate(),media,resultFile});
  const env = {...process.env,ELECTRON_RUN_AS_NODE:"1"};
  delete env.ISLAND_USER_DATA;
  return startScenarioTask(cfg,{
    command:electronExe(cfg.islandRepo),args:[bundle,specFile],env,
    label:(reset?"重置场景 · ":"生成场景 · ")+meta.name,script:"scenario:"+meta.id,
    workspaceId:meta.workspaceId,workspaceName:meta.name,
    onClose(run) {
      if (run.status!=="done") return;
      const result=readJson(resultFile);
      if (!result?.ok || result.scenario!==meta.id || result.root!==temp.root) throw Error("场景生成结果不完整");
      install(cfg,meta,temp,result.id,ws);
    },
  });
}
