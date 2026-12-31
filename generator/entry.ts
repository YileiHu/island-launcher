import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DataRoot } from "@island/electron/dataRoot";
import { ManagedSettings } from "@island/electron/managedSettings";
import {
  addGrowthTask,
  bindManagedSettings,
  catalogConnection,
  closeDatabase,
  createGrowthCapability,
  createGrowthDomain,
  ensureCurrentGrowthSeason,
  setSetting,
} from "@island/electron/database";
import { Catalog } from "@island/electron/library/catalog";

const spec = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const rootPath = spec.root;
const profileDir = spec.profile;
const version = spec.version;
const scenario = spec.scenario;
const today = spec.today;
const media = spec.media || { pdfs: [], image: null };
const TAG = { brick: "#b65439", gold: "#bf872f", blue: "#506fa6", green: "#65834b", violet: "#8d69ab", teal: "#338d90", pink: "#b04e69", slate: "#777581" };

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
}

function note(vaultAbs, rel, body, tags = []) {
  const fm = tags.length ? `---\ntags: [${tags.join(", ")}]\n---\n\n` : "";
  write(path.join(vaultAbs, rel), fm + body);
}

function textNode(id, text, x, y, opts = {}) {
  return {
    kind: "text", id, text, notes: "", color: opts.color ?? "", align: "left", valign: "top",
    fontSize: opts.fontSize ?? 14, bold: !!opts.bold, x, y,
    width: opts.width ?? 220, height: opts.height ?? 88, manualMinHeight: null,
  };
}

function edge(id, source, target, label = "") {
  return {
    id, source, target, sourceHandle: "right", targetHandle: "left", label, labelPosition: 0.5,
    arc: 0.2, avoidNodes: true, pathType: "bezier", sourceEnd: "none", targetEnd: "arrow",
    strokeWidth: 1.5, lineStyle: "solid",
  };
}

function canvasDoc(nodes, edges = [], groups = []) {
  return { version: 3, kind: "canvas", viewport: { x: 0, y: 0, zoom: 1 }, nodes, groups, edges, ink: [] };
}

async function main() {
  fs.mkdirSync(rootPath, { recursive: true });
  if (fs.readdirSync(rootPath).length) throw new Error(`数据根目录必须为空：${rootPath}`);
  fs.mkdirSync(profileDir, { recursive: true });

  const root = new DataRoot(rootPath, profileDir);
  root.open(true, version);
  const ms = new ManagedSettings(root, profileDir);
  bindManagedSettings(ms);
  const db = catalogConnection();

  const vaults = [];
  const vault = (dir, name) => {
    const abs = path.join(rootPath, "Notes", dir);
    fs.mkdirSync(abs, { recursive: true });
    vaults.push({ path: abs, name });
    return abs;
  };
  const copyPdf = (rel, poolIndex) => {
    if (!media.pdfs.length) return false;
    const src = media.pdfs[((poolIndex % media.pdfs.length) + media.pdfs.length) % media.pdfs.length];
    const dest = path.join(rootPath, "PDFs", rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    return true;
  };
  const writeCanvas = (name, doc) => write(path.join(rootPath, "Whiteboards", name), typeof doc === "string" ? doc : JSON.stringify(doc, null, 2));

  const info = { notes: 0, pdfs: 0, canvases: 0, collections: 0, tasks: 0 };

  // ---------- 场景：empty ----------
  function buildEmpty() {
    vault("笔记", "笔记");
  }

  // ---------- 场景：dirty ----------
  async function buildDirty() {
    const base = vault("笔记", "笔记");
    const longName = "超长文件名_这是一个非常非常长的文件名用来验证列表截断与文件系统路径长度限制是否正常显示和打开_2026-12-26.md";
    const longPdfName = "超长文件名_PDF_这是一个非常非常长的PDF文件名用来验证列表截断与打开_2026-12-26.pdf";
    const longCanvasName = "超长文件名_白板_这是一个非常非常长的白板文件名用来验证列表截断与打开_2026-12-26.json";
    const deep = Array.from({ length: 12 }, (_, i) => `第${i + 1}层`).join("/");
    const longDir = `很长的目录名_${"目录".repeat(20)}_${"a".repeat(40)}`;
    const png = media.image ? fs.readFileSync(media.image) : Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

    // 健康对照
    const healthy = ["正常笔记一.md", "正常笔记二.md", "子目录/正常笔记三.md", "子目录/正常笔记四.md"];
    for (let i = 0; i < healthy.length; i++) {
      note(base, healthy[i], `# 正常笔记 ${i + 1}\n\n这是一篇健康的笔记，用于和异常项对照。\n\n#正常\n`, ["正常"]);
    }
    note(base, "正常附件笔记.md", "# 正常附件笔记\n\n正文引用了真实存在的图片附件：\n\n![示意图](attachments/diagram.png)\n\n#正常\n", ["正常"]);
    write(path.join(base, "attachments", "diagram.png"), png);

    // frontmatter 异常
    note(base, "损坏frontmatter.md", "---\ntags: [未闭合\nfoo: bar\n---\n\n# 损坏 frontmatter\n\n上面的 frontmatter 故意写坏，验证解析容错。\n", ["异常"]);
    note(base, "非对象frontmatter-数组.md", "---\n- 只是列表\n- 不是映射\n---\n\n# 非对象 frontmatter（数组）\n\nfrontmatter 是数组而不是键值对象。\n", ["异常"]);
    note(base, "非对象frontmatter-标量.md", "---\n只是一个字符串\n---\n\n# 非对象 frontmatter（标量）\n", ["异常"]);
    note(base, "空frontmatter.md", "---\n---\n\n# 空 frontmatter\n\n两条分隔线之间没有任何字段。\n", ["异常"]);
    note(base, "只有frontmatter.md", "---\ntags: [空正文]\ntitle: 只有元数据\n---\n", ["异常"]);
    note(base, "frontmatter类型错误.md", "---\ntags: 不是数组\ntitle: 123\ndate: [1, 2, 3]\n---\n\n# frontmatter 类型错误\n\n字段类型与预期不符。\n", ["异常"]);
    note(base, "frontmatter重复键.md", "---\ntags: [一]\ntags: [二]\ntitle: 重复键\n---\n\n# frontmatter 重复键\n", ["异常"]);
    note(base, "frontmatter嵌套对象.md", "---\nmeta:\n  author: 某人\n  nested:\n    deep: true\ntags: [嵌套]\n---\n\n# frontmatter 嵌套对象\n", ["异常"]);
    note(base, "frontmatter超长.md", `---\ntags: [${Array.from({ length: 120 }, (_, i) => `标签${i + 1}`).join(", ")}]\nsummary: ${"很长的摘要内容".repeat(400)}\n---\n\n# frontmatter 超长\n`, ["异常"]);
    write(path.join(base, "frontmatter含BOM.md"), "\uFEFF---\ntags: [BOM]\n---\n\n# frontmatter 含 BOM\n\nBOM 出现在 frontmatter 之前。\n");
    note(base, "frontmatter未知字段.md", "---\ntitle: 未知字段\nunknownKey: 值\ndraft: true\nweight: 12.5\n---\n\n# frontmatter 未知字段\n", ["异常"]);

    // 编码 / 字节异常
    write(path.join(base, "零字节笔记.md"), "");
    write(path.join(base, "只有空白.md"), "   \n\t\n \n");
    fs.writeFileSync(
      path.join(base, "编码错误.md"),
      Buffer.concat([Buffer.from("# 编码错误\n\n", "utf8"), Buffer.from([0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28]), Buffer.from("\n\n上面混入了非法 UTF-8 字节。\n", "utf8")]),
    );
    fs.writeFileSync(path.join(base, "UTF16-LE编码.md"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("# UTF-16 LE 编码\n\n这是 UTF-16 LE 编码的笔记。\n", "utf16le")]));
    const utf16be = Buffer.from("# UTF-16 BE 编码\n\n这是 UTF-16 BE 编码的笔记。\n", "utf16le");
    utf16be.swap16();
    fs.writeFileSync(path.join(base, "UTF16-BE编码.md"), Buffer.concat([Buffer.from([0xfe, 0xff]), utf16be]));
    write(path.join(base, "BOM开头.md"), "\uFEFF# BOM 开头\n\n文件带 UTF-8 BOM。\n");
    write(path.join(base, "含NUL字节.md"), "# 含 NUL 字节\n\n正文中间有一个 \u0000 空字符，前后文字应仍可读。\n");
    write(path.join(base, "纯CR换行.md"), "# 纯 CR 换行\n\n这一行使用旧的 Mac CR 换行。\n\n- 第一条\n- 第二条\n".replace(/\n/g, "\r"));
    write(path.join(base, "混合换行.md"), "# 混合换行\r\n\r\n第一段 LF\n\n第二段 CRLF\r\n第三段 CR\r");
    fs.writeFileSync(path.join(base, "二进制伪装.md"), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(Array.from({ length: 256 }, (_, i) => i))]));
    write(path.join(base, "超长单行.md"), `# 超长单行\n\n${"没有换行的超长内容".repeat(15000)}\n`);

    // 文件名 / 路径异常
    note(base, longName, "# 超长文件名\n\n验证列表截断与 tooltip。\n", ["异常"]);
    note(base, "带 空格  和#井号.md", "# 特殊文件名\n\n验证搜索与排序。\n", ["异常"]);
    note(base, "特殊字符 100% & [草稿] (v2) #标签.md", "# 特殊字符文件名\n\n文件名包含空格、百分号、&、方括号、括号和井号，验证 URI 编码与链接。\n", ["异常"]);
    note(base, "单引号' 与 分号; 和 @plus+ 等号=.md", "# 单引号与分号\n\n验证 Windows 允许但容易出问题的字符。\n", ["异常"]);
    note(base, "全角符号 ｜＆【】「」.md", "# 全角符号文件名\n", ["异常"]);
    note(base, "emoji 🧪 实验笔记.md", "# emoji 文件名\n\n验证非 BMP 字符文件名。\n", ["异常"]);
    note(base, "大小写扩展名.MD", "# 大写扩展名\n\n扩展名为 .MD，验证扫描是否只认小写 .md。\n", ["异常"]);
    note(base, ".隐藏笔记.md", "# 隐藏笔记\n\n文件名以点开头，扫描应忽略。\n", ["异常"]);
    write(path.join(base, "无扩展名笔记"), "# 无扩展名\n\n没有 .md 扩展名，扫描应忽略。\n");
    note(base, `${deep}/深层笔记.md`, "# 深层笔记\n\n目录嵌套 12 层，验证路径截断与打开。\n", ["异常"]);
    note(base, `${longDir}/长路径笔记.md`, "# 长路径笔记\n\n目录名很长，验证路径长度处理。\n", ["异常"]);
    note(base, "同名/笔记.md", "# 同名笔记 A\n\n位于 同名/ 目录。\n", ["异常"]);
    note(base, "子目录/同名/笔记.md", "# 同名笔记 B\n\n位于 子目录/同名/ 目录，与另一篇同名。\n", ["异常"]);

    // 内容异常
    note(base, "超大笔记.md", ["# 超大笔记", "", ...Array.from({ length: 3000 }, (_, i) => `第 ${i + 1} 段：${"用于验证超大 Markdown 文件读取、编辑与搜索性能的内容。".repeat(6)}\n`)].join("\n"), ["异常"]);
    note(base, "断链笔记.md", ["# 断链笔记", "", "引用不存在的笔记、附件和链接：", "", "- [[不存在的笔记]]", "- ![[不存在的嵌入]]", "- ![缺失图片](attachments/不存在.png)", "- [缺失链接](不存在的文档.md)", ""].join("\n"), ["异常"]);
    note(base, "路径穿越引用.md", ["# 路径穿越引用", "", "引用笔记库之外的文件：", "", "- ![PDF](../PDFs/正常文档.pdf)", "- ![清单](../../.island/manifest.json)", "- [上一级](../正常笔记一.md)", ""].join("\n"), ["异常"]);
    note(base, "空标题.md", "#\n\n# 空标题\n\n##\n", ["异常"]);
    note(base, "未闭合代码块.md", "# 未闭合代码块\n\n```ts\nconst neverClosed = true;\n\n后面的正文仍应显示。\n", ["异常"]);
    note(base, "未闭合数学公式.md", "# 未闭合公式\n\n$$\n\\frac{a}{b}\n\n公式没有闭合。\n", ["异常"]);
    note(base, "超宽表格.md", ["# 超宽表格", "", `| ${Array.from({ length: 80 }, (_, i) => `列${i + 1}`).join(" | ")} |`, `| ${Array.from({ length: 80 }, () => "---").join(" | ")} |`, `| ${Array.from({ length: 80 }, (_, i) => `值${i + 1}`).join(" | ")} |`, ""].join("\n"), ["异常"]);
    note(base, "深层嵌套列表.md", ["# 深层嵌套列表", "", ...Array.from({ length: 50 }, (_, i) => `${"  ".repeat(i)}- 第 ${i + 1} 层`), ""].join("\n"), ["异常"]);
    note(base, "HTML注入笔记.md", "# HTML 注入笔记\n\n<script>alert('xss')</script>\n\n<img src=x onerror=\"alert(1)\">\n\n<iframe src=\"https://example.com\"></iframe>\n", ["异常"]);
    note(base, "重复标题笔记.md", "# 重复标题\n\n## 同名小节\n\n内容一。\n\n## 同名小节\n\n内容二。\n\n## 同名小节\n\n内容三。\n", ["异常"]);
    note(base, "只有标签.md", "#标签一 #标签二 #异常\n", ["异常"]);

    // 附件异常
    note(base, "缺失附件.md", "# 缺失附件\n\n正文引用了不存在的附件：\n\n![不存在的图片](attachments/不存在.png)\n\n#异常\n", ["异常"]);
    note(base, "损坏附件.md", "# 损坏附件\n\n正文引用的附件存在但内容为空（0 字节）：\n\n![损坏图片](attachments/损坏图片.png)\n\n#异常\n", ["异常"]);
    write(path.join(base, "attachments", "损坏图片.png"), "");
    write(path.join(base, "attachments", "伪装图片.png"), "这不是 PNG 图片");
    note(base, "伪装附件引用.md", "# 伪装附件引用\n\n![伪装图片](attachments/伪装图片.png)\n", ["异常"]);
    note(base, "附件只读.md", "# 附件只读\n\n引用只读图片：\n\n![只读图片](attachments/只读图片.png)\n", ["异常"]);
    write(path.join(base, "attachments", "只读图片.png"), png);
    fs.chmodSync(path.join(base, "attachments", "只读图片.png"), 0o444);
    note(base, "大小写不匹配附件.md", "# 大小写不匹配附件\n\n实际文件是 diagram.png，这里写成 Diagram.PNG：\n\n![大小写](attachments/Diagram.PNG)\n", ["异常"]);
    note(base, "附件路径带空格.md", "# 附件路径带空格\n\n![带空格](attachments/图 片 (1).png)\n", ["异常"]);
    write(path.join(base, "attachments", "图 片 (1).png"), png);
    note(base, "附件是目录.md", "# 附件是目录\n\n引用的路径是一个目录而不是文件：\n\n![目录](attachments/子目录/)\n", ["异常"]);
    write(path.join(base, "attachments", "子目录", "占位.txt"), "占位");

    // 只读 / 扫描后变化
    note(base, "只读笔记.md", "# 只读笔记\n\n文件被设为只读，尝试编辑保存应报错。\n", ["异常"]);
    fs.chmodSync(path.join(base, "只读笔记.md"), 0o444);
    note(base, "将被删除的笔记.md", "# 将被删除的笔记\n\n扫描后删除，制造 missing 异常。\n", ["异常"]);
    note(base, "子目录/被删除2.md", "# 被删除 2\n\n扫描后删除，制造 missing 异常。\n", ["异常"]);
    note(base, "被替换的笔记.md", "# 被替换的笔记\n\n扫描后整体替换内容，制造 changed 异常。\n", ["异常"]);
    note(base, "被追加的笔记.md", "# 被追加的笔记\n\n扫描后在末尾追加内容，制造 changed 异常。\n", ["异常"]);
    note(base, "被清空的笔记.md", "# 被清空的笔记\n\n扫描后清空为 0 字节，制造 changed 异常。\n", ["异常"]);
    note(base, "被重命名的笔记.md", "# 被重命名的笔记\n\n扫描后改名，验证自动识别移动（不产生 missing）。\n", ["异常"]);
    note(base, "被移走的笔记.md", "# 被移走的笔记\n\n扫描后复制到新路径并删除原路径，制造 missing 异常。\n", ["异常"]);

    // 库级异常：硬链接会让资料库扫描报 ROOT_LINK，整个库不可用
    const linkVault = vault("链接库", "链接库");
    note(linkVault, "原始笔记.md", "# 原始笔记\n\n同目录的 硬链接.md 与它是同一份物理文件，资料库扫描会报 ROOT_LINK。\n", ["链接"]);
    fs.linkSync(path.join(linkVault, "原始笔记.md"), path.join(linkVault, "硬链接.md"));

    // 空库：目录存在但没有任何文件
    vault("空库", "空库");

    // 杂项库：只有非 .md 文件，扫描后 0 篇笔记
    const miscVault = vault("杂项库", "杂项库");
    write(path.join(miscVault, "说明.txt"), "只有 txt 文件，不应被当作笔记。\n");
    write(path.join(miscVault, "数据.json"), '{"hello":"world"}\n');
    write(path.join(miscVault, "图片.png"), png);

    // 缺失库：扫描后删除整个库目录，验证来源不可用
    const missingVault = vault("缺失库", "缺失库");
    note(missingVault, "被移除的笔记.md", "# 被移除的笔记\n\n扫描后整个笔记库目录被删除，验证来源不可用。\n", ["缺失"]);

    // PDF
    const pdfDir = path.join(rootPath, "PDFs");
    copyPdf("正常文档.pdf", 0);
    copyPdf("多页文档.pdf", 1);
    copyPdf("子目录/嵌套目录文档.pdf", 2);
    copyPdf("子目录/更深/深层文档.pdf", 3);
    copyPdf("中文 文件名 带空格.pdf", 4);
    copyPdf("大写扩展名.PDF", 5);
    copyPdf("特殊字符 100% & [草稿] #1.pdf", 6);
    copyPdf("单引号' 分号; @文档.pdf", 7);
    copyPdf("emoji 📄 文档.pdf", 8);
    copyPdf(longPdfName, 9);
    copyPdf("只读文档.pdf", 10);
    fs.chmodSync(path.join(pdfDir, "只读文档.pdf"), 0o444);
    copyPdf("将被删除.pdf", 11);
    copyPdf("被替换的.pdf", 0);
    copyPdf("被改名的文档.pdf", 1);
    copyPdf("被移走的文档.pdf", 2);
    write(path.join(pdfDir, "零字节.pdf"), "");
    write(path.join(pdfDir, "文本伪装.pdf"), "这不是一个真正的 PDF 文件，只是扩展名为 .pdf 的纯文本。\n");
    write(path.join(pdfDir, "HTML伪装.pdf"), "<!DOCTYPE html><html><body>不是 PDF</body></html>\n");
    fs.writeFileSync(path.join(pdfDir, "图片伪装.pdf"), png);
    fs.writeFileSync(path.join(pdfDir, "二进制垃圾.pdf"), Buffer.from(Array.from({ length: 512 }, (_, i) => (i * 37) % 256)));
    if (media.pdfs.length) {
      const bytes = fs.readFileSync(media.pdfs[0]);
      write(path.join(pdfDir, "截断损坏.pdf"), bytes.subarray(0, Math.min(200, bytes.length)));
      write(path.join(pdfDir, "只有文件头.pdf"), "%PDF-1.4\n");
      write(path.join(pdfDir, "坏xref.pdf"), Buffer.concat([Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n"), Buffer.from("garbage ".repeat(80)), Buffer.from("\nstartxref\n999999999\n%%EOF\n")]));
    }
    write(path.join(pdfDir, "空PDF骨架.pdf"), "%PDF-1.4\n%%EOF\n");
    write(path.join(pdfDir, "嵌套目录/子目录/零字节.pdf"), "");
    write(path.join(pdfDir, "covers", "覆盖目录内文档.pdf"), "%PDF-1.4\n%%EOF\n");
    write(path.join(pdfDir, ".隐藏文档.pdf"), "%PDF-1.4\n%%EOF\n");

    // 白板
    const wb = path.join(rootPath, "Whiteboards");
    writeCanvas("正常白板.json", canvasDoc([textNode("n_d1", "正常白板", 80, 80), textNode("n_d2", "两个节点", 380, 80)], [edge("e_d1", "n_d1", "n_d2")]));
    const manyNodes = Array.from({ length: 20 }, (_, i) => textNode(`n_m${i}`, `节点 ${i + 1}`, 60 + (i % 5) * 240, 60 + Math.floor(i / 5) * 160));
    const manyEdges = Array.from({ length: 19 }, (_, i) => edge(`e_m${i}`, `n_m${i}`, `n_m${i + 1}`, i % 4 === 0 ? "关联" : ""));
    writeCanvas("多节点白板.json", canvasDoc(manyNodes, manyEdges, [{ id: "g_m", name: "分组", color: "", moveContents: true, locked: false, x: 20, y: 20, width: 1320, height: 720 }]));
    writeCanvas("特殊字符 100% & #白板.json", canvasDoc([textNode("n_sp", "特殊文件名白板", 80, 80)]));
    writeCanvas("单引号' 白板.json", canvasDoc([textNode("n_q", "单引号白板", 80, 80)]));
    writeCanvas("emoji 🧩 白板.json", canvasDoc([textNode("n_e", "emoji 白板", 80, 80)]));
    writeCanvas(longCanvasName, canvasDoc([textNode("n_l", "超长文件名白板", 80, 80)]));
    writeCanvas("只读白板.json", canvasDoc([textNode("n_ro", "只读白板", 80, 80)]));
    fs.chmodSync(path.join(wb, "只读白板.json"), 0o444);
    writeCanvas("大写扩展名.JSON", canvasDoc([textNode("n_up", "大写扩展名白板", 80, 80)]));
    writeCanvas("嵌套目录/嵌套白板.json", canvasDoc([textNode("n_nest", "嵌套白板", 80, 80)]));
    writeCanvas(".隐藏白板.json", canvasDoc([textNode("n_hide", "隐藏白板", 80, 80)]));
    writeCanvas("将被删除的白板.json", canvasDoc([textNode("n_del", "将被删除", 80, 80)]));
    writeCanvas("被替换的白板.json", canvasDoc([textNode("n_old", "替换前", 80, 80)]));
    writeCanvas("被改名的白板.json", canvasDoc([textNode("n_rename", "被改名", 80, 80)]));
    writeCanvas("被移走的白板.json", canvasDoc([textNode("n_move", "被移走", 80, 80)]));
    // 损坏与结构异常
    writeCanvas("损坏白板.json", '{ "version": 3, "kind": "canvas", "viewport": { "x": 0, "y": 0, "zoom": 1 }, "nodes": [');
    writeCanvas("未来版本白板.json", JSON.stringify({ ...canvasDoc([textNode("n_f1", "未来版本", 80, 80)]), version: 99 }, null, 2));
    writeCanvas("旧版本白板.json", JSON.stringify({ ...canvasDoc([textNode("n_v1", "旧版本", 80, 80)]), version: 1 }, null, 2));
    writeCanvas("空对象白板.json", "{}");
    writeCanvas("数组白板.json", "[]");
    write(path.join(wb, "零字节白板.json"), "");
    writeCanvas("断链白板.json", canvasDoc([textNode("n_x1", "只有起点", 80, 80)], [edge("e_bad", "n_x1", "n_missing", "指向不存在的节点")]));
    writeCanvas("坏节点白板.json", JSON.stringify({ version: 3, kind: "canvas", viewport: { x: 0, y: 0, zoom: 1 }, nodes: [{ id: "n_unknown", kind: "unknown" }], groups: [], edges: [], ink: [] }, null, 2));
    writeCanvas("重复节点白板.json", canvasDoc([textNode("n_dup", "第一次", 80, 80), textNode("n_dup", "第二次", 380, 80)]));
    writeCanvas("自环白板.json", canvasDoc([textNode("n_loop", "自环", 80, 80)], [edge("e_loop", "n_loop", "n_loop", "指向自己")]));
    writeCanvas("节点非数组白板.json", JSON.stringify({ version: 3, kind: "canvas", viewport: { x: 0, y: 0, zoom: 1 }, nodes: {}, groups: [], edges: [], ink: [] }, null, 2));
    writeCanvas("字符串白板.json", '"这不是白板对象"');
    writeCanvas("数字白板.json", "123");
    writeCanvas("null白板.json", "null");
    writeCanvas("文件节点缺失白板.json", canvasDoc([{ kind: "file", id: "n_file", path: "Notes/笔记/不存在的文件.md", x: 80, y: 80, width: 240, height: 120 }]));
    writeCanvas("超大坐标白板.json", canvasDoc([textNode("n_far", "很远的节点", 1e12, 1e12)]));

    // 用新文件替换原文件（新 fileKey），模拟被其他程序整体替换，制造 changed
    const swapNote = (rel, content) => {
      const target = path.join(rootPath, "Notes/笔记", rel);
      const temp = path.join(rootPath, "Notes/笔记", `.__swap-${Date.now()}-${Math.random().toString(36).slice(2)}.md`);
      write(temp, content);
      fs.renameSync(temp, target);
    };

    const scanResult = await scanAll();

    // 扫描后制造 missing / changed 异常
    for (const rel of ["Notes/笔记/将被删除的笔记.md", "Notes/笔记/子目录/被删除2.md", "PDFs/将被删除.pdf", "Whiteboards/将被删除的白板.json"]) {
      fs.rmSync(path.join(rootPath, rel), { force: true });
    }
    fs.rmSync(path.join(rootPath, "Notes", "缺失库"), { recursive: true, force: true });
    fs.renameSync(path.join(rootPath, "Notes/笔记/被重命名的笔记.md"), path.join(rootPath, "Notes/笔记/被重命名-新名.md"));
    fs.renameSync(path.join(rootPath, "PDFs/被改名的文档.pdf"), path.join(rootPath, "PDFs/被改名-新名.pdf"));
    fs.renameSync(path.join(rootPath, "Whiteboards/被改名的白板.json"), path.join(rootPath, "Whiteboards/被改名-新名.json"));
    for (const [from, to] of [
      ["Notes/笔记/被移走的笔记.md", "Notes/笔记/被移走-新位置.md"],
      ["PDFs/被移走的文档.pdf", "PDFs/被移走-新位置.pdf"],
      ["Whiteboards/被移走的白板.json", "Whiteboards/被移走-新位置.json"],
    ]) {
      fs.copyFileSync(path.join(rootPath, from), path.join(rootPath, to));
      fs.rmSync(path.join(rootPath, from), { force: true });
    }
    swapNote("被替换的笔记.md", "# 被替换的笔记（新内容）\n\n扫描后整体替换内容，大小与摘要都已变化。\n");
    swapNote("被追加的笔记.md", "# 被追加的笔记\n\n扫描后在末尾追加内容，制造 changed 异常。\n\n追加段落：扫描后追加的内容。\n");
    swapNote("被清空的笔记.md", "");
    fs.rmSync(path.join(rootPath, "PDFs/被替换的.pdf"), { force: true });
    if (media.pdfs.length) fs.copyFileSync(media.pdfs[Math.min(3, media.pdfs.length - 1)], path.join(rootPath, "PDFs/被替换的.pdf"));
    else write(path.join(rootPath, "PDFs/被替换的.pdf"), "%PDF-1.4 replaced\n");
    fs.rmSync(path.join(rootPath, "Whiteboards/被替换的白板.json"), { force: true });
    writeCanvas("被替换的白板.json", canvasDoc([textNode("n_new", "替换后", 120, 120), textNode("n_new2", "内容已变化", 420, 120)], [edge("e_new", "n_new", "n_new2")]));

    const repo = scanResult.vaultRepo("笔记");
    const pdfRepo = scanResult.kindRepo("pdf");
    const canvasRepo = scanResult.kindRepo("canvas");

    const healthyCol = collection(repo, "健康对照", { icon: "check-circle", color: TAG.green });
    assign(repo, healthyCol, [...healthy, "正常附件笔记.md"]);
    const contentCol = collection(repo, "内容与编码异常", { icon: "file-warning", color: TAG.gold });
    const gFrontmatter = group(repo, contentCol, "frontmatter 异常", { color: TAG.gold });
    const gEncoding = group(repo, contentCol, "编码与字节异常", { color: TAG.gold });
    const gNames = group(repo, contentCol, "文件名与路径异常", { color: TAG.blue });
    const gContent = group(repo, contentCol, "可打开但内容异常", { color: TAG.gold });
    const gAttach = group(repo, contentCol, "附件异常", { color: TAG.teal });
    const gMissing = group(repo, contentCol, "文件缺失或被替换", { color: TAG.brick });
    assign(repo, gFrontmatter, [
      "损坏frontmatter.md", "非对象frontmatter-数组.md", "非对象frontmatter-标量.md", "空frontmatter.md", "只有frontmatter.md",
      "frontmatter类型错误.md", "frontmatter重复键.md", "frontmatter嵌套对象.md", "frontmatter超长.md", "frontmatter含BOM.md", "frontmatter未知字段.md",
    ]);
    assign(repo, gEncoding, [
      "零字节笔记.md", "只有空白.md", "编码错误.md", "UTF16-LE编码.md", "UTF16-BE编码.md", "BOM开头.md", "含NUL字节.md", "纯CR换行.md", "混合换行.md", "二进制伪装.md", "超长单行.md",
    ]);
    assign(repo, gNames, [
      longName, "带 空格  和#井号.md", "特殊字符 100% & [草稿] (v2) #标签.md", "单引号' 与 分号; 和 @plus+ 等号=.md", "全角符号 ｜＆【】「」.md",
      "emoji 🧪 实验笔记.md", `${deep}/深层笔记.md`, `${longDir}/长路径笔记.md`, "同名/笔记.md", "子目录/同名/笔记.md",
    ]);
    assign(repo, gContent, [
      "超大笔记.md", "断链笔记.md", "路径穿越引用.md", "空标题.md", "未闭合代码块.md", "未闭合数学公式.md",
      "超宽表格.md", "深层嵌套列表.md", "HTML注入笔记.md", "重复标题笔记.md", "只有标签.md", "只读笔记.md",
    ]);
    assign(repo, gAttach, [
      "缺失附件.md", "损坏附件.md", "伪装附件引用.md", "附件只读.md", "大小写不匹配附件.md", "附件路径带空格.md", "附件是目录.md",
    ]);
    assign(repo, gMissing, ["将被删除的笔记.md", "子目录/被删除2.md", "被移走的笔记.md", "被替换的笔记.md", "被追加的笔记.md", "被清空的笔记.md"]);
    const gNoteMoved = group(repo, contentCol, "被改名（自动识别移动）", { color: TAG.teal });
    assign(repo, gNoteMoved, ["被重命名的笔记.md"]);

    const pdfHealthy = collection(pdfRepo, "正常样本", { icon: "file", color: TAG.green });
    assign(pdfRepo, pdfHealthy, [
      "正常文档.pdf", "多页文档.pdf", "子目录/嵌套目录文档.pdf", "子目录/更深/深层文档.pdf", "中文 文件名 带空格.pdf", "大写扩展名.PDF",
      "特殊字符 100% & [草稿] #1.pdf", "单引号' 分号; @文档.pdf", "emoji 📄 文档.pdf", longPdfName, "只读文档.pdf",
    ]);
    const pdfBad = collection(pdfRepo, "异常样本", { icon: "file-warning", color: TAG.brick });
    const gPdfMissing = group(pdfRepo, pdfBad, "缺失或被替换", { color: TAG.brick });
    const gPdfBroken = group(pdfRepo, pdfBad, "无法打开", { color: TAG.gold });
    assign(pdfRepo, gPdfMissing, ["将被删除.pdf", "被替换的.pdf", "被移走的文档.pdf"]);
    const gPdfMoved = group(pdfRepo, pdfHealthy, "被改名（自动识别移动）", { color: TAG.teal });
    assign(pdfRepo, gPdfMoved, ["被改名的文档.pdf"]);
    assign(pdfRepo, gPdfBroken, ["零字节.pdf", "文本伪装.pdf", "HTML伪装.pdf", "图片伪装.pdf", "二进制垃圾.pdf", "截断损坏.pdf", "只有文件头.pdf", "坏xref.pdf", "空PDF骨架.pdf", "嵌套目录/子目录/零字节.pdf"]);

    const canvasCol = collection(canvasRepo, "白板样本", { icon: "grid", color: TAG.blue });
    const gCanvasOk = group(canvasRepo, canvasCol, "正常", { color: TAG.green });
    const gCanvasBad = group(canvasRepo, canvasCol, "损坏或异常", { color: TAG.brick });
    const gCanvasMissing = group(canvasRepo, canvasCol, "缺失或被替换", { color: TAG.gold });
    assign(canvasRepo, gCanvasOk, ["正常白板.json", "多节点白板.json", "特殊字符 100% & #白板.json", "单引号' 白板.json", "emoji 🧩 白板.json", longCanvasName, "只读白板.json", "大写扩展名.JSON"]);
    assign(canvasRepo, gCanvasBad, [
      "损坏白板.json", "未来版本白板.json", "旧版本白板.json", "空对象白板.json", "数组白板.json", "零字节白板.json", "断链白板.json", "坏节点白板.json",
      "重复节点白板.json", "自环白板.json", "节点非数组白板.json", "字符串白板.json", "数字白板.json", "null白板.json", "文件节点缺失白板.json", "超大坐标白板.json",
    ]);
    assign(canvasRepo, gCanvasMissing, ["将被删除的白板.json", "被替换的白板.json", "被移走的白板.json"]);
    const gCanvasMoved = group(canvasRepo, canvasCol, "被改名（自动识别移动）", { color: TAG.teal });
    assign(canvasRepo, gCanvasMoved, ["被改名的白板.json"]);
  }

  // ---------- 场景：broken ----------
  async function buildBroken() {
    const base = vault("笔记", "笔记");
    note(base, "开始.md", "# 开始\n\n这是一个看起来正常的数据区，但数据库在生成后被故意破坏，用于验证启动时停在引导界面。\n\n#正常\n", ["正常"]);
    note(base, "项目/计划.md", "# 计划\n\n- 数据根结构完整\n- manifest 版本正确\n- 数据库损坏，无法打开\n", ["正常"]);
    note(base, "项目/记录.md", "# 记录\n\n这是一篇健康笔记，用于确认数据文件确实存在。\n", ["正常"]);
    copyPdf("示例文档.pdf", 0);
    writeCanvas("示例白板.json", canvasDoc([textNode("n_b1", "示例白板", 80, 80), textNode("n_b2", "数据库已损坏", 380, 80)], [edge("e_b1", "n_b1", "n_b2")]));
    ensureCurrentGrowthSeason();
    const domain = createGrowthDomain("测试", 0.3, "blue");
    createGrowthCapability({ domainId: domain.id, name: "数据恢复", level: 2, targetLevel: 4, targetDate: null, evidenceDefinition: "从引导界面重新定位到可用数据根" });
    addGrowthTask({ title: "验证无法打开数据区的引导界面", scheduledDate: today, dueDate: today });

    const scanResult = await scanAll();
    const repo = scanResult.vaultRepo("笔记");
    const col = collection(repo, "正常", { icon: "folder", color: TAG.green });
    assign(repo, col, ["开始.md", "项目/计划.md", "项目/记录.md"]);
  }

  async function scanAll() {
    setSetting("vault_paths", JSON.stringify(vaults));
    const catalog = new Catalog(root, () => {}, () => {});
    await catalog.all();
    await catalog.close();
    const stored = JSON.parse(db.prepare("SELECT value FROM settings WHERE key='vault_paths'").pluck().get());
    return {
      vaultRepo(directory) {
        const row = stored.find(v => v.directory === directory);
        if (!row) throw new Error(`未找到笔记库 ${directory}`);
        return db.prepare("SELECT repo_id FROM library_repositories WHERE role_key=?").pluck().get(`note/${row.id}`);
      },
      kindRepo(kind) {
        return db.prepare("SELECT repo_id FROM library_repositories WHERE role_key=?").pluck().get(kind);
      },
    };
  }

  function collection(repoId, name, opts = {}) {
    const position = db.prepare("SELECT COALESCE(MAX(position)+1,0) n FROM library_collections WHERE repo_id=? AND parent_id IS NULL").pluck().get(repoId);
    const id = randomUUID();
    db.prepare("INSERT INTO library_collections(collection_id,repo_id,parent_id,kind,name,icon,color,position) VALUES(?,?,NULL,'collection',?,?,?,?)")
      .run(id, repoId, name, opts.icon ?? null, opts.color ?? null, position);
    info.collections += 1;
    return id;
  }

  function group(repoId, parentId, name, opts = {}) {
    const position = db.prepare("SELECT COALESCE(MAX(position)+1,0) n FROM library_collections WHERE repo_id=? AND parent_id=?").pluck().get(repoId, parentId);
    const id = randomUUID();
    db.prepare("INSERT INTO library_collections(collection_id,repo_id,parent_id,kind,name,icon,color,position) VALUES(?,?,?,'group',?,?,?,?)")
      .run(id, repoId, parentId, name, opts.icon ?? null, opts.color ?? null, position);
    return id;
  }

  function assign(repoId, collectionId, relatives) {
    for (const rel of relatives) {
      const resource = db.prepare("SELECT r.resource_id id FROM library_resources r JOIN library_local_files f ON f.resource_id=r.resource_id AND f.repo_id=r.repo_id WHERE r.repo_id=? AND f.relative_path=? AND r.lifecycle='active'").get(repoId, rel);
      if (!resource) {
        console.error(`[generator] 资源不存在，跳过归属：${rel}`);
        continue;
      }
      const position = db.prepare("SELECT COALESCE(MAX(position)+1,0) n FROM library_memberships WHERE repo_id=? AND collection_id=?").pluck().get(repoId, collectionId);
      db.prepare("INSERT OR REPLACE INTO library_memberships(resource_id,repo_id,collection_id,position) VALUES(?,?,?,?)").run(resource.id, repoId, collectionId, position);
    }
  }

  if (scenario === "empty") buildEmpty();
  else if (scenario === "dirty") await buildDirty();
  else if (scenario === "broken") await buildBroken();
  else throw new Error(`未知场景：${scenario}`);

  const manifest = JSON.parse(fs.readFileSync(path.join(rootPath, ".island", "manifest.json"), "utf8"));
  root.commit();
  closeDatabase();
  root.release();

  // broken 场景：保留 manifest 与文件结构，只把数据库覆盖成垃圾字节，启动时停在引导界面
  if (scenario === "broken") {
    const dbFile = path.join(rootPath, ".island", "app.db");
    for (const suffix of ["-wal", "-shm", "-journal"]) fs.rmSync(dbFile + suffix, { force: true });
    fs.writeFileSync(dbFile, Buffer.concat([Buffer.from("ISLAND-BROKEN-DATABASE\n"), Buffer.alloc(4096, 0x2a)]));
  }

  const result = {
    ok: true,
    scenario,
    root: rootPath,
    profile: profileDir,
    id: manifest.id,
    formatVersion: manifest.version,
    ...info,
    vaults: vaults.length,
  };
  if (spec.resultFile) fs.writeFileSync(spec.resultFile, JSON.stringify(result, null, 2));
  console.log("__ISLAND_GEN_RESULT__" + JSON.stringify(result));
}

main().catch(error => {
  console.error(error?.stack || String(error));
  process.exit(1);
});
