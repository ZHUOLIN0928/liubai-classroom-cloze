# 留白 · 课堂挖空工作台

这是从 Lnk Lumen 主产品拆出的纯前端在线工作台，给老师在课堂默写、投影与课件中制作“挖空”材料。

- 官网：`https://zhuolin0928.github.io/liubai-classroom-cloze/`
- 在线工作台：`https://zhuolin0928.github.io/liubai-classroom-cloze/workbench/`

公开源码只包含可编辑示例内容。完整课堂内容库由独立的非公开发布流程注入线上站点，不进入公开源码仓库或公开 Git 历史；已发布的在线站点为教学使用提供内容，但内容本身不以开源许可证授权再分发。

它不读取主产品的 SQLite 学习记录、不联网、不含账号，也不会改写 Lnk Lumen 的内容库。默认的三篇课文仅是基于现有内容库的可编辑示例；浏览器会把老师自己的内容库保存在当前浏览器的 LocalStorage 中。

第一次打开时，已发布站点会直接载入构建时注入的课堂库；一旦教师编辑或手动导入 JSON，浏览器中的本地库优先，绝不会被后续静态库覆盖。

## 运行

无需安装依赖。以任意静态服务器打开这个目录，例如：

```bash
python3 -m http.server 4173
```

然后访问 `http://127.0.0.1:4173`。

本目录上一级的 `content-library-backup/content-library.json` 是本次整理时保留的完整内容库副本，可用于本地构建。它是静态备份，不会自动与任何外部内容库同步。若需要从 Lnk Lumen SQLite 重新导出，须在具备该数据库访问权限时显式传入 `--db <数据库路径>`；不再依赖工作目录相对位置。

```bash
npm run export:lnk-library -- --db /path/to/lnk-lumen.sqlite3
```

由本目录构建纯在线发布站点时，可直接使用保留的内容库副本：

```bash
npm run build:public-release -- \
  --content ../content-library-backup/content-library.json \
  --out /release/site
```

## 课堂操作

- 使用 `⌘K` 速选篇目（或点击顶栏篇目按钮），也可以通过内容库面板直接编辑原文与词类标注。
- 用“随机、句首、句尾、挖实词、挖虚词”快速生成；规则会叠加，并实时反映在当前画布。
- 单画布同屏操作：在画布内点按单字切换留白，按住并逐字拖抹连续挖空或恢复，长篇自动实时分页，可随时撤销。
- 选择 16:9、4:3、A4 横/纵或自定义比例，切换纸白、墨灰、暖砂主题与下划线、方框、留白样式。
- 支持一键直接复制固定下划线格式的挖空文本，或导出 2× PNG 图片。

## 内容库 JSON 格式

可从页面左下“导出本地内容库”获得完整模板，再导入回来。每一篇至少需要 `title` 与 `text`：

```json
[
  {
    "id": "my-text-1",
    "title": "示例篇目",
    "author": "作者",
    "dynasty": "朝代",
    "stage": "高中",
    "text": "第一段原文。\n\n第二段原文。",
    "anchors": [
      { "term": "而", "type": "function" },
      { "term": "学", "type": "content" }
    ]
  }
]
```

`type` 的 `content` 表示文言实词，`function` 表示文言虚词。一个标注词会匹配原文中全部相同位置；在编辑器中仍可手动调整任何单字。
