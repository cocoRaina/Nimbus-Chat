import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { loadHomeSettings, saveHomeSettings } from '../src/storage/homeLayout.ts'

const data = new Map()
const current = 'nibble_ui_prefs_v1'
const previous = 'hamster_home_settings_v1'
const oldest = 'hamster.home.layout.v1'

Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  },
})
globalThis.window = new EventTarget()
beforeEach(() => data.clear())

test('migrates the original flat layout, order, and check-in slot', () => {
  data.set(oldest, JSON.stringify({
    iconOrder: ['health', 'chat'],
    widgetOrder: ['widget-checkin', 'photo'],
    widgets: [{ id: 'photo', type: 'image', imageKey: 'photo-asset', fit: 'contain' }],
    checkinSize: '2x1',
    togetherSince: '2024-05-20T00:00:00Z',
    backgroundImageKey: 'wallpaper',
  }))
  const settings = loadHomeSettings()
  assert.deepEqual(settings.pages[0].widgetOrder, ['widget-checkin', 'photo'])
  assert.deepEqual(settings.pages[0].widgets, [
    { id: 'photo', type: 'image', imageKey: 'photo-asset', fit: 'contain', size: '1x1' },
    { id: 'widget-checkin', type: 'home_card', card: 'checkin', size: '2x1' },
  ])
  assert.deepEqual(settings.iconOrder, ['health', 'chat'])
  assert.equal(settings.backgroundImageKey, 'wallpaper')
  assert.equal(settings.togetherSince, '2024-05-20T00:00:00Z')
  assert.deepEqual(loadHomeSettings(), settings)
})

test('retains multiple pages, empty pages, and original shortcut placement', () => {
  const shortcut = { id: 'pinned-checkin', type: 'app_shortcut', appId: 'checkin', size: '1x1' }
  const photo = { id: 'image', type: 'image', imageDataUrl: 'data:image/png;base64,AA==', size: '2x1' }
  const pages = [
    { widgetOrder: ['image'], widgets: [photo] },
    { widgetOrder: [], widgets: [] },
    { widgetOrder: [shortcut.id], widgets: [shortcut] },
  ]
  data.set(previous, JSON.stringify({ pages, iconTileBgOpacity: 0.5, showEmptySlots: true }))
  const settings = loadHomeSettings()
  assert.deepEqual(settings.pages, pages)
  assert.equal(settings.iconTileBgOpacity, 0.5)
  assert.equal(settings.showEmptySlots, true)
})

test('round-trips hidden widgets, opacity, and all four sizes', () => {
  const widgets = ['1x1', '2x1', '2x2', '4x1'].map((size) => ({
    id: size, type: 'home_card', card: 'weather', size, opacity: 0.5, hidden: true,
  }))
  const pages = [{ widgetOrder: widgets.map(({ id }) => id).reverse(), widgets }]
  saveHomeSettings({ layoutVersion: 2, iconOrder: [], pages })
  assert.equal(JSON.parse(data.get(current)).layoutVersion, 2)
  assert.deepEqual(loadHomeSettings().pages, pages)
})
