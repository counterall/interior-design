# 编辑器（2D 平面图 / 3D）：保存到 GitHub / 下载改动 / 多方案

这份说明给 Kan 和家里人用：怎么在网站上挪家具、把改动保存到 GitHub 仓库，或者下载改动文件发给设计师；同一个房子还可以有好几套家具方案（第 6 节）。

网站：https://counterall.github.io/interior-design/

> **只读网站**：如果 GitHub Pages 是用 `READ_ONLY` 构建的（仓库设置里的 Actions 变量，见下面「只读构建」和 README「Read-only site」），网站只能看（3D / 2D / 漫游 / 清单 / 切换方案），没有编辑、保存、下载改动。这时编辑只在本机做：`npm run dev`，下面的说明都指本机打开的页面。

## 1. 编辑家具

1. 打开网站，点 **2D 平面图**，再点底部工具栏的 **编辑**。
2. 点一件家具选中它，拖动或用 ◀▲▼▶ 微调；也可以 **＋ 添加**、**复制一件**、**删除**、**移到 2F/1F**、**多选** 一起移动。
3. 改动会自动存在这台设备的浏览器里（工具栏显示「有 N 处未保存改动」），关掉页面再打开还在。**↶ 撤销** / **↷ 重做** 随时可用。

也可以直接在 3D 里挪，见下面的「在 3D 里编辑」。

### 在 3D 里编辑

1. 在 **3D** 视图（不是第一人称漫游）点底部的 **编辑**。不开编辑时，点一件家具也会显示它的橙色框和尺寸卡片（名称、尺寸、离左墙 / 离窗墙，和 2D 里的数字一样）。
2. **选中**：点家具选中，再点一下同一个地方选后面那件（例如茶几 → 地毯），点空白处取消选中。透明的外墙（镜头那一侧变淡的墙）可以点穿；不透明的墙、楼板挡住的家具点不到。固定物件（厨房、走廊柱、窗帘等）可以选中看尺寸，但不能移动。
3. **拖动**：按住**已选中**的家具拖动（鼠标或一根手指）。家具在水平面上跟着手指走，5 cm 一格，离墙 10 cm 内自动贴墙；电脑上按住 Shift 不吸附。按在别处拖动还是转视角，双指缩放。拖动时第二根手指按下 = 放下（保存这一步）。
4. **挂墙物件**（画、画框、镜子、搁板）：左右拖沿着墙走，**上下拖改离地**，都是 5 cm 一格；离地不会低于地面（2F 储物区的台阶也算）或高过天花板。
5. **取消拖动**：拖动中按 **Esc**，家具回到原位，不记改动。
6. 工具栏和 2D 一样：撤销 / 重做、◀▲▼▶ 微调（方向是房子的方向：▲ = 往窗户，和 2D 平面图一致，不跟着镜头转）、⟲90° / ⟳90°、角度、离左墙 / 离窗墙、挂墙物件的离地 ▲▼、复制一件、删除、移到 2F/1F、复原这件、保存 / 下载改动。键盘：Ctrl/⌘+Z 撤销、Ctrl+Y 重做、方向键微调、Delete 删除。
7. **两层** 视图里 2F 楼板会挡住大部分 1F 家具：要改 1F 的家具，先点 **只看 1F**。在「只看 1F / 只看 2F」时，把家具移到另一层（或撤销到另一层），画面会自动切到那一层，镜头不动。
8. **＋ 添加** 和 **多选** 只在 2D 平面图里有。从 3D 切到 2D（或反过来）时，选中的家具保持选中（如果它在显示的那一层）。

自动保存只存在这台设备、这个浏览器里。要让改动真正进到方案里（所有设备都能看到），用下面两种方法之一。

## 2. 保存到 GitHub（有 token 的人，例如 Kan）

点 **保存**：保存期间页面会被盖住（大约几秒），不能再改。网站把所有未保存的改动合成 **一个提交**，直接提交到仓库的 `main` 分支，只改**当前方案**的文件（主方案是 `projects/<项目>/furniture.json`，其他方案是 `projects/<项目>/schemes/<方案编号>.json`，见第 6 节）。

- 保存成功后页面会自动刷新，家具停在保存后的位置，未保存改动变成 0。
- 顶部出现「已保存 · 网站更新中…」：GitHub Pages 需要大约 1–2 分钟重新部署。部署好后变成「已上线 ✓」。部署完成前，这台设备会先显示刚保存的版本。
- 如果 10 分钟后还没上线，会显示「网站还没更新，可能部署失败」，点链接看 GitHub Actions 的日志（通常是数据检查没通过，发给设计师处理）。改动已经在仓库里了，不会丢。
- 如果 24 小时后网站还没更新，这台设备会改回显示网站自带的版本，并提示一次。

### 冲突

如果你编辑期间，仓库里同一件家具也被改过（例如设计师刚提交了新方案），保存时会弹出冲突列表，写明是哪几件家具：

- **下载冲突的改动**：先把这几处冲突的改动存成文件，发给设计师；
- **只保存其余**：保存没有冲突的改动；冲突的那几处以仓库为准，被丢弃；
- **取消**：什么都不保存，改动还留在本地。

如果在你决定之前仓库又变了、出现了新的冲突，会再弹一次列表，不会悄悄丢掉你没看到的改动。

如果提示「仓库里已经有这些改动了」：例如之前已经保存过、网站还在更新。改动不用再保存，网站更新后刷新，它们会自动消失。

### 出错时的提示

| 提示 | 意思 / 怎么办 |
| --- | --- |
| token 无效或已过期 | token 填错或过期了：在 **⚙ 设置** 里换一个新的 |
| 没有写权限 | token 没有这个仓库的 Contents 读写权限：重新创建 token（见下） |
| GitHub 限流 | 短时间请求太多：按提示的时间以后再试 |
| 找不到仓库或文件，或者 token 没有授权这个仓库 | token 创建时没选这个仓库 |
| 网络错误 | 检查网络后再试 |
| 改动没有通过检查 | 改动后的数据不合规（例如新家具用了目录里没有的商品）：没有提交，把「下载改动」的文件发给设计师 |

## 3. 创建 GitHub token（只需要做一次，每台设备粘贴一次）

用的是 **fine-grained personal access token**，只授权这一个仓库、只能读写文件内容。

1. 登录 GitHub，打开 https://github.com/settings/personal-access-tokens/new （Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token）。
2. **Token name**：例如 `interior-design 网站保存`。
3. **Expiration**：选一个有效期（例如 90 天）。过期后在网站上会提示「token 无效或已过期」，再建一个新的即可。
4. **Repository access**：选 **Only select repositories**，只选 `counterall/interior-design`。
5. **Permissions → Repository permissions → Contents**：选 **Read and write**（Metadata 会自动变成 Read-only）。其他权限都不要开。
6. 点 **Generate token**，复制 `github_pat_…` 开头的那串字符（只显示一次）。
7. 在网站上：2D 平面图 → **编辑** → **⚙ 设置**，粘贴 token，点 **保存 token**。显示「✓ token 有效」就好了（写权限要到第一次保存时才检查：如果提示「没有写权限」，回到第 5 步检查 Contents 是不是 Read and write）。

**忘记 token**：在 ⚙ 设置里点 **忘记 token**，这台设备上的 token 会被删除。不用了的 token 也可以在 GitHub 的同一个页面里删掉（Revoke）。

## 4. 下载改动（没有 GitHub 账号的人）

点 **下载改动**：把当前方案未保存的改动存成一个文件 `<项目>-改动-年月日-时分.json`（不是主方案时文件名里还有方案编号，例如 `aoyuan-loft-s-mxmgcbqm-改动-….json`；文件里的 `"scheme"` 写明是哪个方案）。在 iPhone / iPad 上会弹出分享菜单（可以存到「文件」或直接发微信），电脑上直接下载。把文件发给设计师，设计师用下面的命令合并：

```bash
npm run apply-edits <文件>            # 按文件里的 "scheme" 改对应的方案；--scheme <编号> 必须和它一致
```

**复制改动** 也还在：复制的是改动列表加同样的 JSON，可以直接贴到聊天里。

## 5. 注意事项

- **iPhone / iPad 的 Safari**：网站 7 天没打开，Safari 会清掉这个网站存的数据，包括 token 和未保存的改动。经常用的话，在 Safari 里点分享 → **添加到主屏幕**，从主屏幕图标打开的网站不受这个限制。注意：主屏幕上的网站和 Safari 的存储是**分开的**，Safari 里存的 token 和未保存改动在主屏幕网站里看不到，需要在主屏幕网站里重新粘贴一次 token（以后就一直用它）。重要的改动请尽快保存或下载。
- **token 存在哪里**：token 只存在这台设备浏览器的本地存储里（localStorage），不会上传到别处。不过 `counterall.github.io` 下的其他 GitHub Pages 网站和这个网站共用同一个本地存储，理论上能读到它。这一点已经接受：token 只授权了这一个仓库、只有文件读写权限、有有效期；不放心时可以随时在 GitHub 上删掉它。
- 保存会直接提交到 `main`，不经过 PR。要撤回一次保存：让设计师 revert 那个提交（提交信息以「编辑器保存」开头，写着是哪个方案）。

## 6. 多方案（同一个房子，几套家具摆法）

面板标题旁边的下拉框是 **方案**：默认打开 **主方案**（`furniture.json`）。房子本身（墙、厨房、楼梯）所有方案共用，只有家具不同。

- **切换**：在下拉框里选一个方案，页面会重新加载成那个方案（地址里多了 `?s=<方案编号>`，可以收藏或发给别人；视角 / 平面图 / 漫游位置保持不变）。每个方案的未保存改动分开自动保存，切来切去不会混在一起，也不用先保存。打开网站默认总是主方案。
- **另存为新方案…**：输入方案名（不能和已有方案重名）。网站把当前方案**加上它的未保存改动**存成一个新方案（一个提交），然后打开新方案；原来的方案回到已保存的版本。冲突和检查与「保存」一样（见第 2 节）。网站更新前（约 1–2 分钟）新方案在这台设备上显示为「（网站更新中）」，其他设备要等网站更新后才看得到。
- **改名…**：给当前方案改名（主方案也可以改名）。
- **删除方案**：删除当前方案（主方案不能删）。确认框会写明这台设备上这个方案还有几处未保存改动——删除后它们也会丢失，需要的话先「下载改动」。删除后回到主方案。网站更新前，别的设备可能还会看到这个方案。
- 另存为 / 改名 / 删除都需要 GitHub token（第 3 节）；没有 token 时这三项是灰的，只能切换方案和「下载改动」。
- 如果打开的链接指向一个已经删除的方案，会打开主方案并提示；这台设备上如果还有那个方案的未保存改动，可以「下载改动」发给设计师，或者「丢弃」。
- **清单** 里的 **对比**：选另一个方案，看它（仓库版本，不含它的未保存改动）的要买合计、和当前方案差多少，以及哪些商品的数量不一样。
- 把某个方案变成主方案（设为主方案）请找设计师。

## 技术说明（给设计师 / agent）

- 代码：`src/save/github.ts`（Contents API 客户端，错误信息）、`src/save/save.ts`（`saveEdits`：读 furniture.json + blob sha → `applyEdits` → 冲突 → 用远端的 catalog/ 和 project/house 校验（zod 懒加载 + `crossCheck`）→ `formatJson` → PUT；409 时整个流程重试一次）、`src/save/savedBase.ts`（保存后的本地基准、部署轮询）、`src/save/device.ts`（token、下载）、`src/ui/SaveDialog.tsx`（按钮和对话框）。
- 用 Contents API 而不是 Git Data API：只对这一个文件做乐观锁（blob sha），所以别的提交（README、agent 的 PR）不会造成假冲突，而且只要 2 个请求。
- 本地存储键：token `interior-design:github-token`；保存后的基准 `interior-design:v2:<projectId>:saved` = `{furniture, commitSha, committerDate, savedAt}`。页面加载时（`src/main.tsx`），只要基准比网站自带的版本新，就用它代替打包的 furniture.json（先用 `crossCheck` 对打包的目录检查，不通过就退回打包的文件并提示）。网站的提交时间 ≥ 基准的提交时间（或 sha 相同）、或超过 24 小时，就删掉基准。
- 构建信息：`vite.config.ts` 把提交 sha（`GITHUB_SHA` 或 `git rev-parse HEAD`）和提交时间（`git log -1 --format=%cI`）写进代码（`src/buildInfo.ts`），并生成 `dist/version.json`。保存后每 15 秒带 `?t=` 和 `cache: 'no-store'` 读一次 version.json，最多 10 分钟。
- 3D 编辑（phase 6）：`src/viewer.ts`（`pick3D`、`dragHit3D`、`applyMove`：拖动按 requestAnimationFrame 合并，每帧一次）、`src/three/pick3d.ts`（射线命中顺序）、`src/three/highlight.ts`（橙 / 红框，12 根细长方体，不参与射线和阴影）、`src/edit/geom.ts` `rayPlane` / `grabDelta`（射线和抓取平面的交点；与平面夹角 < 8°、在镜头后面、或远于 15 m 和 2.5 倍抓取点距离中较大的那个时，家具停在上一个位置）、`src/edit/model.ts` `wallDragPose` / `previewPlace`。测试：`tests/drag3d.test.ts`、`tools/edittest.mjs` 里的 "3d:" 检查。
- 测试：`tests/save.test.ts`（单元）、`node tools/savetest.mjs dist [shots]`（E2E，模拟 api.github.com 和 version.json）。
- 只读构建（issue #43）：环境变量 `READ_ONLY` = `true` / `1`（不分大小写，去掉空格；`src/buildInfo.ts` `parseReadOnly`）时，`vite.config.ts` 定义 `__READ_ONLY__`，`version.json` 带 `readOnly`。`src/main.tsx` 不用 localStorage（`storage = null`：不读自动保存、保存后的基准、方案索引，也不写；存着的键原样留着，也没有「浏览器不允许本地存储」提示），不传 `save`；`src/ui/App.tsx` 不显示 EditBar / DeployStatus / OrphanEdits，方案下拉框换成只能切换的 `SchemeSwitch`；`viewer.setEdit(true)` 无效。**设置方法**：GitHub 仓库 Settings → Secrets and variables → Actions → Variables → 新建**仓库级**变量 `READ_ONLY` = `true`（不要建在 `github-pages` 环境上：构建 job 没有声明 environment，环境变量传不到；声明了又会让构建也等审批）。本机：`READ_ONLY=true npm run dev` / `npm run build`；`.env` 文件不起作用。**隐藏按钮不等于安全**：真正防止保存的是 GitHub token（只存在粘贴过它的设备上）。测试：`tests/readonly.test.tsx`、`node tools/readonlytest.mjs [shots]`。
- 多方案：`src/schemes.ts`（方案编号 `s-<毫秒 base36>`，永不重用；路径 `schemePath`；存储 id：主方案 = 项目 id，其他 = `<项目>~<编号>`，所以主方案的键和以前一样；`?s=` 的 `pickScheme`；本地索引 `interior-design:v2:<项目>:schemes` = `{pending, deleted}`：本机新建、网站还没有的方案（从保存后的基准打开），和本机删除、网站可能还有的方案（隐藏）；网站的版本 ≥ 那个提交、或超过 24 小时就清掉）、`src/save/save.ts`（`createScheme`：读当前方案 → 和保存一样的 `applyEdits` / 冲突 / 校验 → 改 `name` 和 `$schema` → 不带 sha 的 PUT，422 换一个编号重试；`renameScheme`；`deleteScheme`：带 sha 的 DELETE）、`src/ui/SchemeMenu.tsx`（下拉框和对话框）。测试：`tests/schemes.test.ts`、`node tools/schemetest.mjs dist [shots]`。
