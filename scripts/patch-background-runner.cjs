// Background Runner 3.0.0 declares channelId but omits it when decoding JSON.
const { readFileSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')

const file = resolve(__dirname, '../node_modules/@capacitor/background-runner/android/src/main/java/io/ionic/backgroundrunner/plugin/api/Notification.kt')
const source = readFileSync(file, 'utf8')
const anchor = '        actionTypeId = jsonObject.optString("actionTypeId", null)'
const channel = '        channelId = jsonObject.optString("channelId", null)'

if (!source.includes(channel)) {
  if (!source.includes(anchor)) throw new Error('Review Background Runner channelId support before upgrading')
  writeFileSync(file, source.replace(anchor, anchor + '\n' + channel))
}
