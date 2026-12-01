# jxzxehallMCP

用于北京理工大学本硕博一体化教学系统的教师端 MCP 工具箱。Codex 通过本地标准输入输出与服务通信，服务驱动本机 Google Chrome。首版正在逐项验收，应用和操作的实际验证情况见 [能力与验收](CAPABILITIES.md)。

## 本机安装

准备 macOS、Google Chrome、Node.js 22 或更新版本、npm、Codex 和可访问学校教务系统的教师账号。在仓库根目录运行下列命令。

~~~sh
npm ci
codex mcp add jxzxehall -- "$(command -v node)" "$PWD/src/main.js"
~~~

也可在 Codex 的 MCP 设置中添加 STDIO 服务。命令填入终端执行 `command -v node` 得到的绝对路径，参数填入仓库中 `src/main.js` 的绝对路径。配置加载后，在新的 Codex 会话中让它调用 `jxzx_capabilities`，这一步可以在离线时核验工具发现。

在本机验收中，桌面应用内置的 CLI 与当前配置兼容。如终端找到的旧版 CLI 在读取已有 `agents` 配置时报错，可直接使用以下命令或桌面的 MCP 设置。

~~~sh
/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex mcp add jxzxehall -- "$(command -v node)" "$PWD/src/main.js"
~~~

让 Codex 调用 `jxzx_open_portal`。专用 Chrome 出现后，在这个窗口进入教师登录并完成学校认证。再让 Codex 列出可用应用。学校有时在浏览器重启后显示游客首页，这时需在新窗口再登录一次。浏览器与 MCP 会话同时保持打开可以继续读取同一组应用与表单。

默认配置位于 `~/Library/Application Support/jxzxehallMCP/chrome`。可以在 MCP 启动环境里设置 `JXZX_PROFILE_DIR` 指向仓库外另一个专用目录的绝对路径。同一配置同时供一个 MCP 进程使用；出现 `PROFILE_IN_USE` 时，结束使用该配置的早先服务，再启动本次服务。日常 Chrome 可同时运行。

## 使用示例

- “列出我可以打开的教师应用，找出和课表有关的服务。”
- “打开本科课程学生名单，读出当前页面的教学班。随后进入我指定班的学生名单，列出页面可见的姓名和学号。”
- “读取我的监考安排，把网页上显示的学期和已完成、未完成场次一起列出来。”
- “用研究生学生成绩查询页面的原生导出，将结果放到我指定的本地目录。”如仅返回弹窗或系统未生成文件，工具会报告导出未核验。
- “打开指定教学班的调课表单，填写调整理由，最后让我在浏览器检查。”工具会先返回本次表单标识、已识别字段、附件槽和真实出现的草稿控件。

| 工具 | 使用方式 |
| --- | --- |
| `jxzx_capabilities` | 不打开浏览器即可查看当前应用编号、视图及验收信息。 |
| `jxzx_open_portal`、`jxzx_list_services`、`jxzx_open_service` | 开启或检查登录。可用关键词搜教师账号可见的服务，从服务说明进入应用。 |
| `jxzx_read_service` | 返回可见文字、表格单元格与字段值。用 `nextOffset` 继续读同一页面。 |
| `jxzx_open_view`、`jxzx_query_service`、`jxzx_change_page` | 打开已登记的查询页或行明细，填写可唯一识别的原生查询字段，使用页面的上一页/下一页。 |
| `jxzx_list_favorites`、`jxzx_set_favorite` | 读门户收藏，将应用收藏状态设为用户指定的值并回读。 |
| `jxzx_read_messages`、`jxzx_mark_messages_read` | 读消息面板的可见文字，按单条标题或全部范围标记已读并核验状态。 |
| `jxzx_export` | 从已登记的原生控件取得真实浏览器下载，保存到已有绝对目录，保留同名旧文件。 |
| `jxzx_open_form`、`jxzx_fill_form` | 通过教学班定位登记的业务表单，填写该实例中可核对的字段。返回结果区分已填写和已保存。 |
| `jxzx_save_draft`、`jxzx_attach_file` | 操作本次表单上的明确草稿按钮或有业务标签的附件槽。附件结果区分已选择文件与页面报告上传成功。 |

学校页面的登录权限、可见学期及样本决定能取得的结果。遇到 `CONTROL_UNAVAILABLE`、`FIELD_UNAVAILABLE` 或 `DRAFT_UNAVAILABLE` 时，查看网页现有入口及表单。`WRITE_OUTCOME_UNKNOWN` 表示写入可能已经发生，应先在学校页面回读，再决定是否重试。正式提交请在专用 Chrome 里自行完成。

门户仅显示收藏设置时会返回 `settings_only`。需要逐项核验时，`jxzx_list_favorites` 的 `inspectCards=true` 可读取各服务说明里的收藏控件。消息内容区没有可见文字时会返回 `no_message_content_visible`。这两种状态均保留“是否为空”待核实。可用 `jxzx_open_portal` 的 `diagnostics=true` 检查既定导航标签的元素类型、可见性和布局类名。

## 开发验证

~~~sh
npm ci
npm test
~~~

测试使用本机无头 Chrome、临时浏览器上下文、合成教师门户和十五个合成应用。测试通过请求拦截提供 `.invalid` 页面。它还通过官方 MCP 客户端启动子进程，验证标准连接、工具目录和返回结构。真实教务系统的分项验收记录见 [能力与验收](CAPABILITIES.md)。

真实姓名、学号、成绩等可见业务字段会直接返回查询客户端。仓库与测试仅使用合成数据。生产浏览器配置和导出的真实文件保存在仓库外。[需求记录](docs/REQUIREMENTS.md)

源码以 MIT 许可证公开。当前版本为开发版，真实环境的逐项验收状态见 [能力与验收](CAPABILITIES.md)。[MIT 许可证](LICENSE)
