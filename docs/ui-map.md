# Nimbus 界面地图

从要改的控件开始。路径相对 `src/pages/`。样式入口保留原来的加载顺序，同名规则可能在后加载的文件中覆盖。先用浏览器查看最终生效的选择器。

## 聊天

[ChatPage.tsx](../src/pages/ChatPage.tsx) 组装页面、消息列表、输入栏和通用弹窗。[ChatPage.css](../src/pages/ChatPage.css) 按顺序引入 `chat/styles/`。下表中聊天组件和交互文件均在 `chat/`，另标路径除外。

| 控件 | 组件与交互 | CSS |
|---|---|---|
| 壁纸、页面高度、面板展开时的布局 | useChatAppearance、ChatPage | layout |
| 顶栏、忙碌提示、模型菜单、手动压缩 | ChatHeader、useHeaderMenu | header |
| 气泡、回执、头像、时间、思考链 | [ChatMessageRow](../src/pages/ChatMessageRow.tsx)、useChatHistory、[useChatScroll](../src/chat/useChatScroll.ts) | messages、conversation |
| 长按、引用、复制、表情回应 | MessageMenu、useMessageMenu | message-menu |
| 草稿、编辑、发送、失败恢复 | useComposer 管输入，真正入队在 [useChatComposer](../src/chat/useChatComposer.ts) | composer |
| 相机和附件 | AttachmentPanel、CameraDialog、useAttachments | panels、media |
| 表情面板、批量导入 | StickerPanel、StickerDialogs、useStickerLibrary | panels、media |
| 录音与通话 | useRecording、useChatCall、[CallOverlay](../src/components/CallOverlay.tsx) | media |
| 收藏相册和玩具库 | SavedItemDialogs、useSavedItems | 通用 ConfirmDialog |

## 设置

[SettingsPage.tsx](../src/pages/SettingsPage.tsx) 负责页面路由、分组和离开确认。分区组件在 [settings](../src/pages/settings)，表单草稿、校验、保存和未保存提示在 [useSettingsForm.ts](../src/pages/settings/useSettingsForm.ts)。分区组件直接接收对应表单字段。

| 页面 | 组件 | 浏览器入口 |
|---|---|---|
| 模型与 API | ModelSettings | /settings/preferences?section=models |
| 生成与思考 | GenerationSettings | /settings/preferences?section=generation |
| 上下文压缩 | CompressionSettings | /settings/preferences?section=compression |
| 自动提取记忆 | MemorySettings | /settings/preferences?section=memory |
| 人设与主页文案 | PersonaSettings | /settings/preferences?section=persona |

主题、语音、天气、唤醒和 VPS 设置分别看 ChatThemeSettings、VoiceSettings、WeatherSettings、WakeSettings、ServiceSettings。

[SettingsPage.css](../src/pages/SettingsPage.css) 按顺序引入 `settings/styles/` 下的 layout、controls、fields、relay-presets、avatar、cards。全局色板和共用控件在 [ui.css](../src/styles/ui.css)，跨页面外观在 [blueHour.css](../src/styles/blueHour.css)。

## 快速验证

改聊天交互时，按改动范围检查打开和关闭面板、键盘收起、编辑取消、发送失败后草稿恢复。改设置时检查分组页与单独分区入口，确认切换分区、保存和放弃修改符合预期。相机、录音、硬件返回和后台切换还要在设备上验证。
