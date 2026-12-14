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

点 **保存**：保存期间页面会被盖住（大约几秒），不能再改。网站把所有未保存的改动合成 **一个提交**，只改**当前方案**的文件（主方案是 `projects/<项目>/furniture.json`，其他方案是 `projects/<项目>/schemes/<方案编号>.json`，见第 6 节）。

**保存不会直接进 `main`**：提交会放到这个项目固定的分支 `editor/<项目>`（例如 `editor/aoyuan-loft`），并开一个合并到 `main` 的 **PR**（标题「编辑器保存：<项目名>」，内容是改动列表）。

- PR 还开着时，之后的每次保存（还有另存为 / 改名 / 删除方案）都加到**同一个分支、同一个 PR** 里。
- PR 合并或关闭以后，下一次保存会先把分支重置到 `main` 的最新版本，再开一个新的 PR。
- GitHub Actions 会自动检查每个 PR（类型检查、数据检查、单元测试、构建，任务名叫 `build`）。**检查通过（绿色 ✓）后，Kan 在 GitHub 上点 Merge 合并**；网站不会自动合并。合并到 `main` 后才会部署网站（部署仍然要 Kan 在 Actions 里批准 `github-pages` 环境）。

保存成功后：

- 页面会自动刷新，家具停在保存后的位置，未保存改动变成 0。
- 顶部出现「已提交到 **PR #n** · 合并后生效」，点 PR #n 打开 GitHub 上的 PR。PR 合并前，这台设备一直显示刚保存的版本（即使 `main` 在这期间有了别的新提交）。
- 如果 GitHub 说 PR 落后于 `main` 或有冲突，横幅里会提示：在 PR 页面点 **Update branch**（有冲突时按 GitHub 的提示解决）。网站里不能合并或更新分支。
- PR 合并后：网站部署好、或者在本机 `git pull` 并**重新启动** `npm run dev` 之后，这台设备才改回显示仓库里的版本（本机的页面版本是在启动 `npm run dev` 时从本地 git 读的）。
- **撤回一次保存**：在 GitHub 上把那个 PR **关闭（Close，不合并）**。下次打开页面时，这台设备会提示「PR #n 没有合并就关闭了」，然后显示 `main` 的版本；那些改动不会恢复成未保存改动。
- 打开页面时，只要这台设备有 token，网站会向 GitHub 查询 PR 的状态（最多等 5 秒）。没有 token 或查不到时，按旧规则处理：网站的版本比那次保存新、或者超过 7 天，就不再显示保存的版本。

### 冲突

如果你编辑期间，仓库里同一件家具也被改过（例如设计师刚提交了新方案），保存时会弹出冲突列表，写明是哪几件家具：

- **下载冲突的改动**：先把这几处冲突的改动存成文件，发给设计师；
- **只保存其余**：保存没有冲突的改动；冲突的那几处以仓库为准，被丢弃；
- **取消**：什么都不保存，改动还留在本地。

如果在你决定之前仓库又变了、出现了新的冲突，会再弹一次列表，不会悄悄丢掉你没看到的改动。

如果提示「这些改动已经在 PR 里了」（或「仓库里已经有这些改动了」）：例如之前已经保存过。改动不用再保存，PR 合并、网站更新后刷新，它们会自动消失。

### 出错时的提示

| 提示 | 意思 / 怎么办 |
| --- | --- |
| token 无效或已过期 | token 填错或过期了：在 **⚙ 设置** 里换一个新的 |
| 没有写权限 | token 没有这个仓库的 Contents 读写权限：在 GitHub 上编辑 token（见下），Contents 和 Pull requests 都选 Read and write |
| 没有创建 PR 的权限 | token 缺少 **Pull requests: Read and write**：在 GitHub 的 token 页面打开这个 token → Edit → Repository permissions → Pull requests 选 Read and write → Update。不用重新创建，网站里也不用重新粘贴。这个检查在提交之前做，所以什么都没有提交 |
| 已提交到分支 editor/…，但没有 PR | 提交成功了，但开 PR 失败（例如网络问题）：下次保存或方案操作会自动再开；也可以在 GitHub 上手动从这个分支开 PR |
| GitHub 限流 | 短时间请求太多：按提示的时间以后再试 |
| 找不到仓库或文件，或者 token 没有授权这个仓库 | token 创建时没选这个仓库 |
| 网络错误 | 检查网络后再试 |
| 改动没有通过检查 | 改动后的数据不合规（例如新家具用了目录里没有的商品）：没有提交，把「下载改动」的文件发给设计师 |

## 3. 创建 GitHub token（只需要做一次，每台设备粘贴一次）

用的是 **fine-grained personal access token**，只授权这一个仓库、只能读写文件内容和 PR。

1. 登录 GitHub，打开 https://github.com/settings/personal-access-tokens/new （Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token）。
2. **Token name**：例如 `interior-design 网站保存`。
3. **Expiration**：选一个有效期（例如 90 天）。过期后在网站上会提示「token 无效或已过期」，再建一个新的即可。
4. **Repository access**：选 **Only select repositories**，只选 `counterall/interior-design`。
5. **Permissions → Repository permissions**：**Contents** 选 **Read and write**，**Pull requests** 也选 **Read and write**（Metadata 会自动变成 Read-only）。其他权限都不要开。
   - 已经有一个只开了 Contents 的旧 token？不用重新创建：在 https://github.com/settings/personal-access-tokens 里点开它 → **Edit** → 把 Pull requests 改成 Read and write → **Update**。
6. 点 **Generate token**，复制 `github_pat_…` 开头的那串字符（只显示一次）。
7. 在网站上：2D 平面图 → **编辑** → **⚙ 设置**，粘贴 token，点 **保存 token**。显示「✓ token 有效」就好了（写权限和 PR 权限要到第一次保存时才检查：如果提示「没有写权限」或「没有创建 PR 的权限」，回到第 5 步检查 Contents 和 Pull requests 是不是 Read and write）。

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
- 保存不会直接提交到 `main`，总是经过 PR（见第 2 节）。要撤回还没合并的保存：关闭那个 PR。已经合并的：让设计师 revert 合并提交。

### 可选：保护 main（GitHub ruleset）

可以在 GitHub 仓库 **Settings → Rules → Rulesets → New branch ruleset** 给 `main` 加规则：Target branches 选 default branch，勾 **Require a pull request before merging** 和 **Require status checks to pass**（添加检查 `build`）。这样没通过检查的 PR 不能合并。

注意：这个规则也会**挡住所有直接推送到 main 的提交**（包括 Kan 自己在本机 `git push`）。如果还需要直接推送，在同一个 ruleset 的 **Bypass list** 里把自己（或 Repository admin 角色）加进去。

## 6. 多方案（同一个房子，几套家具摆法）

面板标题旁边的下拉框是 **方案**：默认打开 **主方案**（`furniture.json`）。房子本身（墙、厨房、楼梯）所有方案共用，只有家具不同。

- **切换**：在下拉框里选一个方案，页面会重新加载成那个方案（地址里多了 `?s=<方案编号>`，可以收藏或发给别人；视角 / 平面图 / 漫游位置保持不变）。每个方案的未保存改动分开自动保存，切来切去不会混在一起，也不用先保存。打开网站默认总是主方案。
- **另存为新方案…**：输入方案名（不能和已有方案重名）。网站把当前方案**加上它的未保存改动**存成一个新方案（一个提交，进第 2 节的 PR），然后打开新方案；原来的方案回到已保存的版本。冲突和检查与「保存」一样（见第 2 节）。PR 合并、网站更新前，新方案在这台设备上显示为「（PR 待合并）」，其他设备要等合并、网站更新后才看得到。PR 没合并就关闭的话，这个新方案会从这台设备的列表里消失。
- **改名…**：给当前方案改名（主方案也可以改名）。
- **删除方案**：删除当前方案（主方案不能删）。确认框会写明这台设备上这个方案还有几处未保存改动——删除后它们也会丢失，需要的话先「下载改动」。删除后回到主方案。删除也是进 PR 的提交：PR 合并、网站更新前，别的设备还会看到这个方案；PR 没合并就关闭的话，这个方案会重新出现。
- 另存为 / 改名 / 删除都需要 GitHub token（第 3 节）；没有 token 时这三项是灰的，只能切换方案和「下载改动」。
- 如果打开的链接指向一个已经删除的方案，会打开主方案并提示；这台设备上如果还有那个方案的未保存改动，可以「下载改动」发给设计师，或者「丢弃」。
- **清单** 里的 **对比**：选另一个方案，看它（仓库版本，不含它的未保存改动）的要买合计、和当前方案差多少，以及哪些商品的数量不一样。
- 把某个方案变成主方案（设为主方案）请找设计师。

## 技术说明（给设计师 / agent）

- PR 流程（issue #46）：`src/save/pr.ts`。`prepareBranch`：先找 `editor/<id>` 的 open PR（`GET /pulls?head=counterall:editor/<id>&state=open&base=main`），有就直接在分支上提交；没有就先检查 PR 权限（`POST /pulls` 用一个不可能存在的 head：422 = 有权限，403 = 没有，什么都不会创建），再看分支：不存在 → 在 main 的 head 创建；没有自己的提交（`GET /compare/main...editor/<id>` 的 `ahead_by` = 0，例如创建后那次保存没通过检查）→ 移到 main 的 head，保证不会从旧的 main 读文件；分支 head 还是最近一个 PR 的 head 且那个 PR 已合并或关闭 → `PATCH /git/refs/heads/editor/<id>`（`force: true`）重置到 main；否则（上次开 PR 失败后的提交）原样复用。`finishPr`：提交后没有 open PR 就开一个；开失败不撤销提交（结果带 `prError`，下次再开）。保存后的基准和方案索引记下 PR 号（`pr`）；`src/main.tsx` 在有 token 时先查这些 PR 的状态（`fetchPrStates`，5 秒超时）再建页面，`src/save/savedBase.ts` `fate` 决定保留 / 丢弃。PR 保存不轮询 `version.json`。
- CI：`.github/workflows/pages.yml` 也在 `pull_request`（目标 main）时运行 `build` job（typecheck / check / test / build），不上传、不部署；并发组 `pages-<ref>`，PR 上新的推送会取消正在跑的。用 PAT 创建的 PR 和推送会触发 workflow（只有 `GITHUB_TOKEN` 的不会）。
- 代码：`src/save/github.ts`（Contents API 客户端，refs / PR 调用，错误信息）、`src/save/save.ts`（`saveEdits`：读 furniture.json + blob sha → `applyEdits` → 冲突 → 用远端的 catalog/ 和 project/house 校验（zod 懒加载 + `crossCheck`）→ `formatJson` → PUT 到 `branch`；409 时整个流程重试一次）、`src/save/savedBase.ts`（保存后的本地基准、部署轮询）、`src/save/device.ts`（token、下载）、`src/ui/SaveDialog.tsx`（按钮和对话框）。
- 用 Contents API 而不是 Git Data API：只对这一个文件做乐观锁（blob sha），所以别的提交（README、agent 的 PR）不会造成假冲突，而且只要 2 个请求。
- 本地存储键：token `interior-design:github-token`；保存后的基准 `interior-design:v2:<projectId>:saved` = `{furniture, commitSha, committerDate, savedAt, pr?}`。页面加载时（`src/main.tsx`），只要基准还该保留，就用它代替打包的 furniture.json（先用 `crossCheck` 对打包的目录检查，不通过就退回打包的文件并提示）。有 PR 号时：PR open → 保留；merged → 网站的版本包含合并提交（sha 相同或提交时间 ≥ merged_at）就删掉，否则合并 24 小时后删；closed → 删掉并提示。PR 状态未知或没有 PR 号：网站的提交时间 ≥ 基准的提交时间（或 sha 相同）就删掉，超过 24 小时（有 PR 号：7 天）也删掉。
- 构建信息：`vite.config.ts` 把提交 sha（`GITHUB_SHA` 或 `git rev-parse HEAD`）和提交时间（`git log -1 --format=%cI`）写进代码（`src/buildInfo.ts`），并生成 `dist/version.json`。保存后每 15 秒带 `?t=` 和 `cache: 'no-store'` 读一次 version.json，最多 10 分钟。
- 3D 编辑（phase 6）：`src/viewer.ts`（`pick3D`、`dragHit3D`、`applyMove`：拖动按 requestAnimationFrame 合并，每帧一次）、`src/three/pick3d.ts`（射线命中顺序）、`src/three/highlight.ts`（橙 / 红框，12 根细长方体，不参与射线和阴影）、`src/edit/geom.ts` `rayPlane` / `grabDelta`（射线和抓取平面的交点；与平面夹角 < 8°、在镜头后面、或远于 15 m 和 2.5 倍抓取点距离中较大的那个时，家具停在上一个位置）、`src/edit/model.ts` `wallDragPose` / `previewPlace`。测试：`tests/drag3d.test.ts`、`tools/edittest.mjs` 里的 "3d:" 检查。
- 测试：`tests/save.test.ts`、`tests/pr.test.ts`（PR 流程、PR 状态，单元）、`node tools/savetest.mjs [shots]`（E2E，模拟 api.github.com（含分支和 PR）和 version.json；默认测试用固定家具数据构建的网站，见 README「Tests and live data」）。
- 只读构建（issue #43）：环境变量 `READ_ONLY` = `true` / `1`（不分大小写，去掉空格；`src/buildInfo.ts` `parseReadOnly`）时，`vite.config.ts` 定义 `__READ_ONLY__`，`version.json` 带 `readOnly`。`src/main.tsx` 不用 localStorage（`storage = null`：不读自动保存、保存后的基准、方案索引，也不写；存着的键原样留着，也没有「浏览器不允许本地存储」提示），不传 `save`；`src/ui/App.tsx` 不显示 EditBar / DeployStatus / OrphanEdits，方案下拉框换成只能切换的 `SchemeSwitch`；`viewer.setEdit(true)` 无效。**设置方法**：GitHub 仓库 Settings → Secrets and variables → Actions → Variables → 新建**仓库级**变量 `READ_ONLY` = `true`（不要建在 `github-pages` 环境上：构建 job 没有声明 environment，环境变量传不到；声明了又会让构建也等审批）。本机：`READ_ONLY=true npm run dev` / `npm run build`；`.env` 文件不起作用。**隐藏按钮不等于安全**：真正防止保存的是 GitHub token（只存在粘贴过它的设备上）。测试：`tests/readonly.test.tsx`、`node tools/readonlytest.mjs [shots]`。
- 多方案：`src/schemes.ts`（方案编号 `s-<毫秒 base36>`，永不重用；路径 `schemePath`；存储 id：主方案 = 项目 id，其他 = `<项目>~<编号>`，所以主方案的键和以前一样；`?s=` 的 `pickScheme`；本地索引 `interior-design:v2:<项目>:schemes` = `{pending, deleted}`：本机新建、网站还没有的方案（从保存后的基准打开），和本机删除、网站可能还有的方案（隐藏）；网站的版本 ≥ 那个提交、或超过 24 小时就清掉）、`src/save/save.ts`（`createScheme`：读当前方案 → 和保存一样的 `applyEdits` / 冲突 / 校验 → 改 `name` 和 `$schema` → 不带 sha 的 PUT，422 换一个编号重试；`renameScheme`；`deleteScheme`：带 sha 的 DELETE）、`src/ui/SchemeMenu.tsx`（下拉框和对话框）。测试：`tests/schemes.test.ts`、`node tools/schemetest.mjs [shots]`。
