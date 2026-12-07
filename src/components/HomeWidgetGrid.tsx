import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { HomeWidgetData } from '../hooks/useHomeWidgetData'
import {
  createImageKey, loadImageDataUrl, saveImageBlob, widgetSizes,
  type DecorativeWidget, type HomeCard, type HomePageData,
} from '../storage/homeLayout'

export const homeCardLabels: Record<HomeCard, string> = {
  couple: '我们', checkin: '每日打卡', weather: '天气', mood: '碎碎念',
  activity: '沈暮的独处动态', dates: '纪念日', memory: '那天的回忆',
}

const shortcutRoutes: Record<string, [string, string]> = {
  chat: ['聊天', '/chat'], checkin: ['打卡', '/checkin'], snacks: ['朋友圈', '/snacks'],
  syzygy: ['沈暮', '/snacks'], memory: ['记忆', '/memory-vault'], health: ['健康', '/health-sync'],
  usage: ['用量', '/usage'], settings: ['设置', '/settings'], export: ['导出', '/export'],
  'home-layout': ['主页设置', '/home-layout'],
}

const labels = {
  text: '文字', image: '图片', spacer: '留白', app_shortcut: '快捷入口',
  health_panel: '健康', screen_time: '屏幕时间', period: '周期',
}

function WidgetImage({ widget }: { widget: Extract<DecorativeWidget, { type: 'image' }> }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    if (widget.imageKey) {
      void loadImageDataUrl(widget.imageKey).then((image) => { if (active) setUrl(image) })
    }
    return () => { active = false }
  }, [widget.imageKey])
  const source = url ?? widget.imageDataUrl
  return source ? <img className="home-widget-image" src={source} alt="" style={{ objectFit: widget.fit }} /> : <span>尚未添加图片</span>
}

function WidgetContent({ widget, cards, data }: {
  widget: DecorativeWidget
  cards: Record<HomeCard, ReactNode>
  data?: HomeWidgetData
}) {
  switch (widget.type) {
    case 'home_card': return cards[widget.card]
    case 'text': return <div className="glass-card home-widget-content">{widget.text}</div>
    case 'image': return <div className="glass-card home-widget-content"><WidgetImage key={widget.imageKey} widget={widget} /></div>
    case 'spacer': return null
    case 'app_shortcut': {
      const route = shortcutRoutes[widget.appId]
      return route ? <Link className="glass-card home-widget-content" to={route[1]}>{route[0]}</Link> : <span>{widget.appId}</span>
    }
    case 'health_panel':
      return <Link className="glass-card home-widget-content" to="/health-sync">健康 · {data?.healthRow?.steps ?? '—'} 步</Link>
    case 'screen_time':
      return <Link className="glass-card home-widget-content" to="/health-sync">屏幕时间 · {data?.screenTime?.total_minutes ?? '—'} 分钟</Link>
    case 'period':
      return <Link className="glass-card home-widget-content" to="/health-sync">周期 · {data?.periodMetrics ? `第 ${data.periodMetrics.cycleDay} 天` : '暂无记录'}</Link>
  }
}

type DragState = { id: string; pointer: number; target: string | null }

export default function HomeWidgetGrid({ page, cards, data, editing, onEdit, onChange }: {
  page: HomePageData
  cards: Record<HomeCard, ReactNode>
  data?: HomeWidgetData
  editing: boolean
  onEdit: () => void
  onChange: (update: (page: HomePageData) => HomePageData) => void
}) {
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null)
  const suppressClick = useRef(false)
  const drag = useRef<DragState | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [imageError, setImageError] = useState('')
  const widgets = new Map(page.widgets.map((widget) => [widget.id, widget]))
  const ordered = page.widgetOrder.flatMap((id) => {
    const widget = widgets.get(id)
    return widget ? [widget] : []
  })

  function clearHold() {
    if (hold.current) window.clearTimeout(hold.current.timer)
    hold.current = null
  }
  useEffect(() => clearHold, [])

  function patch(id: string, change: Partial<DecorativeWidget>) {
    onChange((current) => ({ ...current, widgets: current.widgets.map((widget) => widget.id === id ? { ...widget, ...change } as DecorativeWidget : widget) }))
  }
  function move(id: string, target: string) {
    const order = [...page.widgetOrder]
    const from = order.indexOf(id)
    const to = order.indexOf(target)
    if (from < 0 || to < 0 || from === to) return
    order.splice(from, 1)
    order.splice(to, 0, id)
    onChange((current) => ({ ...current, widgetOrder: order }))
  }
  function startHold(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return
    suppressClick.current = false
    if (editing) return
    clearHold()
    hold.current = { x: event.clientX, y: event.clientY, timer: window.setTimeout(() => {
      suppressClick.current = true
      hold.current = null
      onEdit()
    }, 500) }
  }
  function trackHold(event: PointerEvent) {
    const start = hold.current
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) clearHold()
  }
  function finishDrag(event: PointerEvent, commit: boolean) {
    const current = drag.current
    if (!current || current.pointer !== event.pointerId) return
    if (commit && current.target) move(current.id, current.target)
    drag.current = null
    setDropTarget(null)
  }

  return (
    <div className="home-widget-grid" onPointerDown={startHold} onPointerMove={trackHold}
      onPointerCancel={clearHold} onPointerUp={clearHold} onContextMenu={(event) => {
        if (!editing && (hold.current || suppressClick.current)) event.preventDefault()
      }}
      onClickCapture={(event) => {
        if (!suppressClick.current) return
        suppressClick.current = false
        event.preventDefault()
        event.stopPropagation()
      }}>
      {ordered.map((widget, index) => {
        if (!editing && widget.hidden) return null
        const label = widget.type === 'home_card' ? homeCardLabels[widget.card] : labels[widget.type]
        return (
          <div key={widget.id} data-home-widget={widget.id} data-size={widget.size ?? '1x1'}
            className={`home-widget${dropTarget === widget.id ? ' home-widget--target' : ''}`}>
            <div className="home-widget-preview" inert={editing}
              style={{ '--widget-opacity': widget.hidden ? 0.35 : widget.opacity ?? 1 } as CSSProperties}>
              <WidgetContent widget={widget} cards={cards} data={data} />
            </div>
            {editing && <div className="home-widget-controls">
              <strong>{label}</strong>
              <div className="home-widget-reorder">
                <button type="button" aria-label={`拖动${label}`} className="home-widget-handle"
                  onPointerDown={(event) => {
                    if (!event.isPrimary || event.button !== 0) return
                    event.currentTarget.setPointerCapture(event.pointerId)
                    drag.current = { id: widget.id, pointer: event.pointerId, target: null }
                  }}
                  onPointerMove={(event) => {
                    const current = drag.current
                    if (current?.pointer !== event.pointerId) return
                    const item = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-home-widget]')
                    current.target = item?.dataset.homeWidget ?? null
                    setDropTarget(current.target)
                  }}
                  onLostPointerCapture={(event) => finishDrag(event, false)}
                  onPointerUp={(event) => finishDrag(event, true)}
                  onPointerCancel={(event) => finishDrag(event, false)}>拖动</button>
                <button type="button" aria-label={`前移${label}`} disabled={index === 0}
                  onClick={() => move(widget.id, ordered[index - 1].id)}>←</button>
                <button type="button" aria-label={`后移${label}`} disabled={index === ordered.length - 1}
                  onClick={() => move(widget.id, ordered[index + 1].id)}>→</button>
              </div>
              <label>尺寸 <select value={widget.size ?? '1x1'} onChange={(event) =>
                patch(widget.id, { size: widgetSizes[event.currentTarget.selectedIndex] })}>
                {widgetSizes.map((size) => <option key={size} value={size}>{size.replace('x', '×')}</option>)}
              </select></label>
              <label>不透明度 <input type="range" min="0.15" max="1" step="0.05" value={widget.opacity ?? 1}
                onChange={(event) => patch(widget.id, { opacity: event.currentTarget.valueAsNumber })} /></label>
              <label><input type="checkbox" checked={widget.hidden ?? false}
                onChange={(event) => patch(widget.id, { hidden: event.currentTarget.checked })} /> 隐藏</label>
              {widget.type === 'text' && <textarea aria-label="组件文字" value={widget.text}
                onChange={(event) => patch(widget.id, { text: event.currentTarget.value })} />}
              {widget.type === 'image' && <label>选择图片 <input type="file" accept="image/*"
                onChange={async (event) => {
                  const file = event.currentTarget.files?.[0]
                  if (!file) return
                  setImageError('')
                  try {
                    const key = await saveImageBlob(file, createImageKey())
                    patch(widget.id, { imageKey: key })
                  } catch {
                    setImageError('图片保存失败，请重试。')
                  }
                }} /></label>}
            </div>}
          </div>
        )
      })}
      {imageError && <p role="alert">{imageError}</p>}
    </div>
  )
}
