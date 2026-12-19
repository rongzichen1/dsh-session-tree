# 对话树

把流程上相关的对话接成一棵树，顺手标注前后关系；相关对话推荐和关键词搜索可以同时用。

这是 DeepSeek Harness（DSH）的插件包：同时提供侧栏抽屉和模型工具 `conversation_tree`。

## 安装

在 DeepSeek Harness 的插件管理器里添加插件，安装源填：

```
github:rongzichen1/dsh-session-tree
```

或者用命令行（把 `desktop` 换成你实际使用的 profile 名）：

```sh
dsh plugin --profile desktop add github:rongzichen1/dsh-session-tree
```

如果当前 DSH 版本不认 `github:` 简写，可以改用完整地址 `git+https://github.com/rongzichen1/dsh-session-tree.git`，或者克隆本仓库后在插件管理器里从本地目录安装。

装好后确认插件列表里的「对话树」已启用，侧栏底部（设置按钮旁边）会出现分支图标。

## 怎么用

- 侧栏底部、设置按钮旁边多一个分支图标，点开是右侧抽屉。
- 抽屉按组显示：一组里从最早的那个会话开始，往下一层层接后续；每条关系上面可以有一句说明。
- 点会话标题直接跳过去；行尾的 `⊕` 把这个会话接到另一个会话后面，`✎` 改说明，`✕` 断开。
- 没接过的会话堆在「未归类」里，不会消失。
- 也可以不动手：在对话里说「把最近的对话理成树」，模型会用 `conversation_tree` 工具读会话内容后自动归类并写说明。
- 打开某个会话后点侧栏底部的树图标：抽屉顶部会多出「当前会话 → 相关对话」，展开就是同一套宽松候选，每条可以「打开」或「接上」；下面的树照旧按保守分类显示，互不影响。
- 在某个会话里直接问模型「这个对话相关的有哪些对话」时，用 `conversation_tree related`：它比面板宽松，正文引用、同组/派生、标题用词相近、同工作区时间接近、共同引用同一会话都算候选，默认给 15 个并逐条写明理由；没指定会话时取最近活跃的那个。这些只是候选，面板的分类不会因此变化。
- 抽屉顶部的「引用线索」是自动扫出来的候选：会话正文里提到过别的会话（用户亲口说的 3 分、模型提到的 1 分），或在这个会话里用工具查过哪个会话（查过几次记几次）。提到类的点「接上」才连；查过类只是「打开」看看，别当成前后关系。
- 抽屉里第二个输入框搜关键词：默认同时搜**会话标题、用户提问、助手回答**，下面的勾选框可以只留其中几项（至少留一个）。多个关键词用空格分隔，**全部出现**才算这个会话命中（不要求相邻，不区分大小写）。结果按命中处数和最近活跃排序，每条显示命中总数、标题/提问/回答分别命中多少处，以及带角色标记（标题/提问/回答）和关键词高亮的一段摘录；点标题打开会话。
- 「当前会话 → 相关对话」和关键词搜索互不影响，可以在同一个抽屉里同时显示、同时使用。
- 也可以在对话里直接说「搜一下既提到…又提到…的对话」，模型会用 `conversation_tree action=search query="关键词1 关键词2"`，可加 `fields: ["title", "question"]` 限定范围。要搜一个必须连续出现的词组，用 `keywords: ["词组一", "词组二"]`。相关对话用 `related`，两类查询可以同时发起。

## 关键词搜索怎么算

- 搜索范围分三项：`title` 是会话标题；`question` 只算用户的文字消息（去掉系统提醒/时间快照等合成提示）；`answer` 只算助手的文字消息。默认三项全搜；不搜组名、连线说明、工具输出或思考内容（组名/标题/说明仍可用 `find`）。
- 每个关键词都必须在同一个会话里出现至少一次，不要求在同一条消息或相邻。关键词允许落在不同的已选范围里（比如一个只在标题、另一个只在回答）；如果某个词只出现在未勾选的范围，则不算命中。结果里的命中数和摘录只统计已选范围，摘录优先取同时覆盖关键词最多的消息。
- 按不区分大小写的字面文本匹配（`ABC` 命中 `abc`，`a-b` 只命中字面的 `a-b`）；中文不用分词，任意子串都可以。
- 一次最多 8 个关键词、单个最长 80 个字符（按 Unicode 字符计）。`find` 仍只按组名/标题/说明找，不读正文；关键词搜索用 `search`。
- 为了快，读出的文字只在当前 DSH 进程内存里缓存，随会话更新失效、会话删除时清掉；不写磁盘索引，不新增数据文件，也不联网。第一次包含正文的搜索会读一遍全部会话，所以慢一点；只搜标题时不读正文。

## 引用线索怎么扫

- 插件在后台用 Host 的会话接口逐个读正文（每次请求最多扫几个，全部扫完约一分多钟），结果缓存在 `$DSH_HOME/session-tree/refs.json`。
- 只认两类痕迹：`session-xxxxxxxx` 形式的 id、和原样出现的会话标题（按谁说的计分，与提到 id 相同）；工具结果不算，只算用户和模型写的话，以及工具参数里点名的会话。
- 一条消息里点名超过 4 个会话（或一次工具调用里超过 3 个）当列表忽略，避免报告式罗列把权重刷爆。
- 权重只用来排序提示。它说明「提得多」，不说明一定在同一条工作线上——最终接不接由你点。

## 数据与隐私

- 关系数据存在本机 `$DSH_HOME/session-tree/graph.json`（Windows 默认 `C:\Users\<你>\.dsh\session-tree\graph.json`）；`refs.json`、`titles.json` 是本机缓存。仓库里不包含任何会话数据。
- `graph.json` 记三样东西：每个会话的「前因」是哪个会话、那条例子的说明，以及分组名。会话本身的内容一个字都不改。
- 插件自己不发网络请求、不调用模型；除了点开会话之外只和本机 DSH Host 通信。
- 关键词搜索不新增任何磁盘文件：搜出的文字只在内存里，进程退出就没了；搜索缓存里不存会话之外的东西。已有缓存文件 `titles.json` 在标题缺失或过期时照旧可能刷新。
- 重新开一个新会话时，如果它是从某个会话 fork 出来的，会自然显示在那个会话下面（标「派生」），不用手动接。

## 边界

- 一个会话最多有一个「前因」。要表示分叉，就是从同一个会话接出多个后续。
- 只列不属于子代理的普通会话；空会话（刚建没说话）不列。
- 插件关掉后按钮、抽屉和工具一起消失，`graph.json` 留着；再打开就恢复。
- 分组不会自动发生。不开插件的话，抽屉和工具都不在了，但文件还在。

## License

[MIT](LICENSE) © 2026 rongzichen1

---

English: a DeepSeek Harness plugin. A sidebar-foot button opens a drawer that shows conversations grouped into relationship trees, each link annotated with one line. Links are stored locally in `$DSH_HOME/session-tree/graph.json`; session content is never modified and nothing leaves the machine. The `conversation_tree` tool lets the agent group sessions after reading them, look up related conversations (`related`), or run keyword search (`action=search query="keyword1 keyword2"`): by default it searches session titles, user questions and assistant answers; `fields: ["title","question","answer"]` narrows the scope. Every keyword must appear in the selected fields of one session (not necessarily adjacent, case-insensitive); results carry total hits, per-field and per-keyword counts, and the snippet's field. The drawer highlights matched keywords in its snippets; the tool returns plain-text snippets prefixed with their field. Related-conversation lookup and keyword search are independent and can be used together. Extracted text is cached in process memory only (no disk index, no extra data files); a title-only search does not read message bodies.

Install in DeepSeek Harness with the plugin manager using `github:rongzichen1/dsh-session-tree`, or run `dsh plugin --profile desktop add github:rongzichen1/dsh-session-tree`. Licensed under MIT.
