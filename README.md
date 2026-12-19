# 对话树

把流程上相关的对话接成一棵树，顺手标注前后关系。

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

## 引用线索怎么扫

- 插件在后台用 Host 的会话接口逐个读正文（每次请求最多扫几个，全部扫完约一分多钟），结果缓存在 `$DSH_HOME/session-tree/refs.json`。
- 只认两类痕迹：`session-xxxxxxxx` 形式的 id、和原样出现的会话标题（按谁说的计分，与提到 id 相同）；工具结果不算，只算用户和模型写的话，以及工具参数里点名的会话。
- 一条消息里点名超过 4 个会话（或一次工具调用里超过 3 个）当列表忽略，避免报告式罗列把权重刷爆。
- 权重只用来排序提示。它说明「提得多」，不说明一定在同一条工作线上——最终接不接由你点。

## 数据与隐私

- 关系数据存在本机 `$DSH_HOME/session-tree/graph.json`（Windows 默认 `C:\Users\<你>\.dsh\session-tree\graph.json`）；`refs.json`、`titles.json` 是本机缓存。仓库里不包含任何会话数据。
- `graph.json` 记三样东西：每个会话的「前因」是哪个会话、那条例子的说明，以及分组名。会话本身的内容一个字都不改。
- 插件自己不发网络请求、不调用模型；除了点开会话之外只和本机 DSH Host 通信。
- 重新开一个新会话时，如果它是从某个会话 fork 出来的，会自然显示在那个会话下面（标「派生」），不用手动接。

## 边界

- 一个会话最多有一个「前因」。要表示分叉，就是从同一个会话接出多个后续。
- 只列不属于子代理的普通会话；空会话（刚建没说话）不列。
- 插件关掉后按钮、抽屉和工具一起消失，`graph.json` 留着；再打开就恢复。
- 分组不会自动发生。不开插件的话，抽屉和工具都不在了，但文件还在。

## License

[MIT](LICENSE) © 2026 rongzichen1

---

English: a DeepSeek Harness plugin. A sidebar-foot button opens a drawer that shows conversations grouped into relationship trees, each link annotated with one line. Links are stored locally in `$DSH_HOME/session-tree/graph.json`; session content is never modified and nothing leaves the machine. The `conversation_tree` tool lets the agent group sessions after reading them.

Install in DeepSeek Harness with the plugin manager using `github:rongzichen1/dsh-session-tree`, or run `dsh plugin --profile desktop add github:rongzichen1/dsh-session-tree`. Licensed under MIT.
